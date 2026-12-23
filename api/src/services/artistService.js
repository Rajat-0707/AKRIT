import User from '../models/User.js';
import ArtistProfile from '../models/ArtistProfile.js';
import { cache, keys, TTL } from '../lib/redis.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { saveImage, deleteImage, normalizeImageInput, publicImageUrl, sameImage } from '../lib/images.js';

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const contains = (text) => ({ $regex: escapeRegex(text), $options: 'i' });

// ---------- cache invalidation ----------

export async function bumpSearchVersion() {
  await cache.incr(keys.searchVersion);
}

export async function invalidateArtist(userId) {
  await cache.del(keys.artistMe(userId), keys.artistPublic(userId));
  await bumpSearchVersion();
}

// ---------- response shapes ----------

function locationOut(profile) {
  const c = profile?.location?.coordinates;
  return c ? { latitude: c[1], longitude: c[0] } : null;
}

// Shape used by the search list and the public profile.
function toListItem(user, profile, distanceMeters) {
  return {
    id: user._id,
    name: user.name || null,
    role: 'artist',
    service: user.category || null,
    budget_min: profile?.budget_min ?? null,
    budget_max: profile?.budget_max ?? null,
    rating: profile?.rating_avg ?? null,
    reviews: profile?.reviews_count ?? 0,
    location: user.city || null,
    img: publicImageUrl(profile?.img_url),
    bio: profile?.bio ?? null,
    availability: profile?.availability_status ?? 'available',
    verified: Boolean(profile?.verified),
    coordinates: locationOut(profile),
    ...(distanceMeters !== undefined && { distance_km: Math.round(distanceMeters / 100) / 10 }),
  };
}

// Shape used by the artist's own dashboard.
function toOwnProfile(user, profile) {
  return {
    id: user._id,
    role: user.role,
    name: user.name || null,
    email: user.email,
    service: user.category || null,
    city: user.city || null,
    img: publicImageUrl(profile?.img_url),
    bio: profile?.bio ?? null,
    budget_min: profile?.budget_min ?? null,
    budget_max: profile?.budget_max ?? null,
    availability: profile?.availability_status ?? 'available',
    rating: profile?.rating_avg ?? null,
    reviews: profile?.reviews_count ?? 0,
    verified: Boolean(profile?.verified),
    coordinates: locationOut(profile),
    deposit_percent: profile?.deposit_percent ?? 0,
  };
}

// ---------- reads ----------

export async function getOwnProfile(userId) {
  const cached = await cache.get(keys.artistMe(userId));
  if (cached) return cached;

  const user = await User.findById(userId).select('role name email category city').lean();
  if (!user) throw notFound('User not found');
  if (user.role !== 'artist') throw forbidden('Not an artist account');
  const profile = await ArtistProfile.findOne({ user_id: user._id }).lean();

  const result = toOwnProfile(user, profile);
  await cache.set(keys.artistMe(userId), result, TTL.artist);
  return result;
}

export async function getPublicProfile(artistId) {
  const cached = await cache.get(keys.artistPublic(artistId));
  if (cached) return cached;

  const user = await User.findOne({ _id: artistId, role: 'artist', status: { $ne: 'banned' } }).select('name category city').lean();
  if (!user) throw notFound('Artist not found');
  const profile = await ArtistProfile.findOne({ user_id: user._id }).lean();

  const result = toListItem(user, profile);
  await cache.set(keys.artistPublic(artistId), result, TTL.artist);
  return result;
}

// ---------- search ----------

const SORTS = {
  newest: { _id: -1 },
  rating: { 'profile.rating_avg': -1, 'profile.reviews_count': -1, _id: -1 },
  price_low: { _noPrice: 1, _bmin: 1, _id: -1 },
  price_high: { _bmax: -1, _id: -1 },
  distance: { _distance: 1, _id: -1 },
};

export async function search(params) {
  const { q, service, location, minBudget, maxBudget, limit, offset, available, verified, lat, lng, radiusKm } = params;
  const geo = lat !== undefined && lng !== undefined;
  const sort = params.sort ?? (geo ? 'distance' : 'newest');
  if (sort === 'distance' && !geo) throw badRequest('sort=distance needs lat and lng');

  const version = await cache.getNumber(keys.searchVersion); // null = Redis down, skip the cache
  const cacheKey = version === null ? null : keys.search(version, { ...params, sort });
  if (cacheKey) {
    const cached = await cache.get(cacheKey);
    if (cached) return cached;
  }

  // User input is escaped before it goes into a regex: "(" or "a+++" is a
  // search term, never a pattern that can error or run for seconds (ReDoS).
  const userMatch = { role: 'artist', status: { $ne: 'banned' } };
  if (q) userMatch.$or = [{ name: contains(q) }, { category: contains(q) }];
  if (service) userMatch.category = { $regex: `^${escapeRegex(service)}$`, $options: 'i' };
  if (location) userMatch.city = contains(location);

  const profileMatch = {};
  if (available === 'true') profileMatch.availability_status = { $ne: 'unavailable' };
  if (verified === 'true') profileMatch.verified = true;

  // Effective price range: if only one end is set, it stands for both.
  // Artists with no price at all get _noPrice = 1 so "price: low to high" lists them last.
  const priceFields = {
    $addFields: {
      _bmin: { $ifNull: ['$profile.budget_min', '$profile.budget_max', null] },
      _bmax: { $ifNull: ['$profile.budget_max', '$profile.budget_min', null] },
    },
  };
  const noPriceField = { $addFields: { _noPrice: { $cond: [{ $eq: ['$_bmin', null] }, 1, 0] } } };
  const budgetMatch = [];
  if (minBudget !== undefined || maxBudget !== undefined) {
    // An artist matches when their price range overlaps the requested range.
    const overlap = { _bmin: { $ne: null } };
    if (minBudget !== undefined) overlap._bmax = { $gte: minBudget };
    if (maxBudget !== undefined) overlap._bmin = { $ne: null, $lte: maxBudget };
    budgetMatch.push({ $match: overlap });
  }

  const page = [{ $skip: offset }, { $limit: limit }];
  let pipeline;
  let model;

  if (geo) {
    // $geoNear must be the first stage, so this search starts from profiles
    // (which hold the location) and joins the user afterwards.
    model = ArtistProfile;
    pipeline = [
      {
        $geoNear: {
          near: { type: 'Point', coordinates: [lng, lat] },
          distanceField: '_distance',
          maxDistance: radiusKm * 1000,
          spherical: true,
          query: profileMatch,
        },
      },
      { $lookup: { from: User.collection.name, localField: 'user_id', foreignField: '_id', as: 'user' } },
      { $unwind: '$user' },
      // Reshape to the same { ...user, profile } rows as the normal search.
      { $replaceRoot: { newRoot: { $mergeObjects: ['$user', { profile: '$$ROOT', _distance: '$_distance' }] } } },
      { $project: { 'profile.user': 0 } },
      { $match: userMatch },
      priceFields,
      noPriceField,
      ...budgetMatch,
      { $sort: SORTS[sort] },
      { $facet: { items: page, total: [{ $count: 'n' }] } },
    ];
  } else {
    model = User;
    const needsProfileFirst = Object.keys(profileMatch).length || budgetMatch.length || sort !== 'newest';
    const lookupProfile = [
      { $lookup: { from: ArtistProfile.collection.name, localField: '_id', foreignField: 'user_id', as: 'profile' } },
      { $unwind: { path: '$profile', preserveNullAndEmptyArrays: true } },
    ];
    const prefixed = Object.fromEntries(Object.entries(profileMatch).map(([k, v]) => [`profile.${k}`, v]));
    pipeline = needsProfileFirst
      ? [
          { $match: userMatch },
          ...lookupProfile,
          ...(Object.keys(prefixed).length ? [{ $match: prefixed }] : []),
          priceFields,
          noPriceField,
          ...budgetMatch,
          { $sort: SORTS[sort] },
          { $facet: { items: page, total: [{ $count: 'n' }] } },
        ]
      : // Nothing depends on the profile: page the users first, then join only the rows returned.
        [{ $match: userMatch }, { $sort: SORTS.newest }, { $facet: { items: [...page, ...lookupProfile], total: [{ $count: 'n' }] } }];
  }

  const [{ items: rows, total }] = await model.aggregate(pipeline);
  const items = rows.map((row) => toListItem(row, row.profile, geo ? row._distance : undefined));
  const result = { success: true, items, count: items.length, total: total[0]?.n ?? 0, limit, offset, sort };

  if (cacheKey) await cache.set(cacheKey, result, TTL.search);
  return result;
}

// ---------- update ----------

export async function updateOwnProfile(userId, data, photo) {
  const user = await User.findById(userId).select('role').lean();
  if (!user) throw notFound('User not found');
  if (user.role !== 'artist') throw forbidden('Not an artist account');
  const current = await ArtistProfile.findOne({ user_id: userId }).lean();

  const userSet = {};
  const userUnset = {};
  if (data.name !== undefined) userSet.name = data.name;
  if (data.city !== undefined) (data.city ? (userSet.city = data.city) : (userUnset.city = ''));
  if (data.service !== undefined) (data.service ? (userSet.category = data.service) : (userUnset.category = ''));

  const profileSet = {};
  const profileUnset = {};
  if (data.bio !== undefined) (data.bio ? (profileSet.bio = data.bio) : (profileUnset.bio = ''));
  if (data.availability !== undefined) profileSet.availability_status = data.availability;
  if (data.deposit_percent !== undefined) profileSet.deposit_percent = data.deposit_percent;

  // Location: both coordinates, or null for both to remove it.
  if (data.latitude !== undefined || data.longitude !== undefined) {
    if (data.latitude === null && data.longitude === null) profileUnset.location = '';
    else if (data.latitude == null || data.longitude == null) throw badRequest('Send both latitude and longitude');
    else profileSet.location = { type: 'Point', coordinates: [data.longitude, data.latitude] };
  }

  // Budgets: null clears. The min/max check uses the stored value for the side
  // that was not sent, so sending only one of them cannot break the range.
  for (const field of ['budget_min', 'budget_max']) {
    if (data[field] === undefined) continue;
    if (data[field] === null) profileUnset[field] = '';
    else profileSet[field] = data[field];
  }
  const nextMin = data.budget_min !== undefined ? data.budget_min : current?.budget_min;
  const nextMax = data.budget_max !== undefined ? data.budget_max : current?.budget_max;
  if (nextMin != null && nextMax != null && nextMin > nextMax) {
    throw badRequest('budget_min cannot exceed budget_max');
  }

  // Image: an uploaded photo wins over an "img" URL sent in the same request.
  let newImage;
  if (!photo && data.img !== undefined) {
    newImage = normalizeImageInput(data.img); // throws 400 on a bad URL; null = remove
  }
  if (photo) newImage = await saveImage(photo.buffer); // written only after all checks above passed
  if (newImage !== undefined) {
    if (newImage === null) profileUnset.img_url = '';
    else profileSet.img_url = newImage;
  }

  try {
    if (Object.keys(userSet).length || Object.keys(userUnset).length) {
      await User.updateOne(
        { _id: userId },
        { ...(Object.keys(userSet).length && { $set: userSet }), ...(Object.keys(userUnset).length && { $unset: userUnset }) },
        { runValidators: true }
      );
    }
    await ArtistProfile.updateOne(
      { user_id: userId },
      {
        $setOnInsert: { user_id: userId },
        ...(Object.keys(profileSet).length && { $set: profileSet }),
        ...(Object.keys(profileUnset).length && { $unset: profileUnset }),
      },
      { upsert: true, runValidators: true }
    );
  } catch (err) {
    if (photo && newImage) await deleteImage(newImage);
    throw err;
  }

  // The old photo file is removed once the new one is saved (but not when the
  // "new" value is the same image, e.g. the dashboard re-sending the current URL).
  if (newImage !== undefined && current?.img_url && !sameImage(current.img_url, newImage)) {
    await deleteImage(current.img_url);
  }

  // Any change (name, city, service, photo, budget, availability) clears the
  // cached profile and every cached search, not only profile-table changes.
  await invalidateArtist(userId);

  const finalImage = newImage !== undefined ? newImage : current?.img_url;
  return { img: publicImageUrl(finalImage) };
}

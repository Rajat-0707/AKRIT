// Prints every artist with their profile, to check registration and photo
// uploads by hand. Usage: npm run check:artists
import 'dotenv/config';
import mongoose from 'mongoose';
import User from '../src/models/User.js';
import ArtistProfile from '../src/models/ArtistProfile.js';

const uri = process.env.MONGO_URI;
if (!uri) {
  console.error('MONGO_URI is not set');
  process.exit(1);
}

try {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  const artists = await User.find({ role: 'artist' }).select('name email').lean();
  const profiles = await ArtistProfile.find({ user_id: { $in: artists.map((a) => a._id) } }).lean();
  const byUser = new Map(profiles.map((p) => [String(p.user_id), p]));

  console.log(`Found ${artists.length} artists in ${mongoose.connection.name}`);
  for (const artist of artists) {
    const p = byUser.get(String(artist._id));
    console.log(`\n${artist.name || artist.email} (${artist._id})`);
    if (!p) {
      console.log('  NO PROFILE');
      continue;
    }
    console.log(`  image:        ${p.img_url || '-'}`);
    console.log(`  budget:       ${p.budget_min ?? '-'} to ${p.budget_max ?? '-'}`);
    console.log(`  availability: ${p.availability_status}`);
  }
} catch (err) {
  console.error('Check failed:', err.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}

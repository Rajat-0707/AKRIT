import { badRequest } from '../lib/errors.js';

// validate(schema, 'body' | 'query' | 'params'): checks the request part and
// puts the cleaned values on req.valid[source]. Controllers read only req.valid.
export const validate = (schema, source = 'body') => (req, _res, next) => {
  const result = schema.safeParse(req[source] ?? {});
  if (!result.success) {
    const details = result.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
    return next(badRequest(details[0].message, details));
  }
  req.valid = { ...(req.valid || {}), [source]: result.data };
  next();
};

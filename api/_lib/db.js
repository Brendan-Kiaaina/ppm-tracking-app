// Database access layer.
// Every API function gets its connection here. The connection string comes from
// the DATABASE_URL environment variable, which is set in Vercel (or in a local
// .env file) and is never sent to the browser.
import pg from 'pg';

const { Pool, types } = pg;

// "timestamp without time zone" columns hold UTC times in this database
// (the app writes them with now() at time zone 'UTC'), so read them back as UTC.
types.setTypeParser(1114, (v) => (v === null ? null : new Date(v.replace(' ', 'T') + 'Z')));
// Keep DATE columns (e.g. release_date) as plain 'YYYY-MM-DD' text so they never shift a day.
types.setTypeParser(1082, (v) => v);

let pool;

function getPool() {
  if (!pool) {
    let url = process.env.DATABASE_URL;
    if (!url) {
      throw new Error('DATABASE_URL is not set. Add it in Vercel (Settings > Environment Variables) or in .env.local.');
    }
    // Supabase requires an encrypted (SSL) connection. We set SSL below, so remove any
    // sslmode=... option from the URL (it would otherwise override our setting).
    url = url.replace(/([?&])sslmode=[^&]*&?/, '$1').replace(/[?&]$/, '');
    const isLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
    pool = new Pool({
      connectionString: url,
      ssl: isLocal ? false : { rejectUnauthorized: false },
      max: 3, // serverless functions should keep few connections open
      idleTimeoutMillis: 10000,
    });
  }
  return pool;
}

// Run a single SQL statement with parameters ($1, $2, ...). Parameters are always
// passed separately from the SQL text, which prevents SQL injection.
export async function query(text, params = []) {
  return getPool().query(text, params);
}

// Run several statements as one all-or-nothing transaction.
export async function withTransaction(work) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  } finally {
    client.release();
  }
}

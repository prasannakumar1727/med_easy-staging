// Prints fresh staging demo credentials. Run on your own machine; never commit the output.
import { randomBytes } from 'node:crypto';

const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const secret = randomBytes(20);
const bits = [...secret].map((b) => b.toString(2).padStart(8, '0')).join('');
const base32 = bits.match(/.{5}/g).map((g) => ABC[parseInt(g, 2)]).join('');

console.log(`STAGING_DEMO_PASSWORD=${randomBytes(18).toString('base64url')}`);
console.log(`STAGING_DEMO_ADMIN_TOTP_SECRET=${secret.toString('hex')}`);
console.log(`Authenticator app setup key (admin only, do not add to Railway): ${base32}`);

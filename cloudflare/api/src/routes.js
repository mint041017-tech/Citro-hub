// Aggregator for API feature modules. Each module exports a default array of
// route objects: { method: 'GET'|'POST'|'PUT'|'DELETE'|'ANY', path, handler }.

import activity from './api/activity.js';
import ai from './api/ai.js';
import astro from './api/astro.js';
import auth from './api/auth.js';
import authQr from './api/auth-qr.js';
import cards from './api/cards.js';
import checkin from './api/checkin.js';
import cook from './api/cook.js';
import cookShop from './api/cook-shop.js';
import draw from './api/draw.js';
import games from './api/games.js';
import lantern from './api/lantern.js';
import misc from './api/misc.js';
import posts from './api/posts.js';
import push from './api/push.js';
import zodiac from './api/zodiac.js';

export default function routes() {
  return [
    ...activity,
    ...ai,
    ...astro,
    ...auth,
    ...authQr,
    ...cards,
    ...checkin,
    ...cook,
    ...cookShop,
    ...draw,
    ...games,
    ...lantern,
    ...misc,
    ...posts,
    ...push,
    ...zodiac,
  ];
}

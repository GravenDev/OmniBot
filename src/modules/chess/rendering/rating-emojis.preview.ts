import type { Previews } from "#lib/images/preview.js";
import { RATING_ASSETS, RATING_ORDER } from "#modules/chess/ratings.js";
import { emojiImage } from "#modules/chess/services/rating-emojis.service.js";

// The application emoji uploaded for each rating badge, one entry per badge,
// named after its asset.
export default Object.fromEntries(
  RATING_ORDER.map((rating) => {
    const name = RATING_ASSETS[rating];
    return [name, () => emojiImage(name)];
  })
) satisfies Previews;

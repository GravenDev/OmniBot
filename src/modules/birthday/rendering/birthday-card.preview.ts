import { createCanvas, loadImage, type Image } from "@napi-rs/canvas";
import {
  renderCelebrationImage,
  renderCelebrationFrame,
} from "#lib/images/celebration-card.js";
import type { Previews } from "#lib/images/preview.js";
import { animationOf, previewT } from "#lib/images/preview.js";
import { birthdayCard } from "#modules/birthday/announcements.js";
import fr from "#modules/birthday/i18n/fr.json" with { type: "json" };

interface Celebrant {
  name: string;
  avatar: Image | null;
}

// Made-up members; their avatars are plain gradients drawn here (no network).
async function avatar(from: string, to: string): Promise<Image> {
  const ctx = createCanvas(256, 256).getContext("2d");
  const gradient = ctx.createLinearGradient(0, 0, 256, 256);
  gradient.addColorStop(0, from);
  gradient.addColorStop(1, to);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 256, 256);
  return loadImage(ctx.canvas.toBuffer("image/png"));
}

const members: Celebrant[] = [
  { name: "Camille", avatar: await avatar("#ff7eb3", "#7b61ff") },
  { name: "Yanis", avatar: await avatar("#43cea2", "#185a9d") },
  { name: "Léa", avatar: null },
  { name: "Nora", avatar: await avatar("#8e2de2", "#4a00e0") },
  { name: "Sacha", avatar: await avatar("#f7971e", "#ffd200") },
];
// At Discord's 32-character limit.
const longName: Celebrant = {
  name: "Maximilienne-Clémentine 🎉 Durand",
  avatar: null,
};

const t = await previewT("birthday", fr);
const today = { year: 2026, month: 11, day: 1 };

function card(celebrants: Celebrant[], template: string | null = null) {
  const { card } = birthdayCard(
    t,
    "fr",
    celebrants.map((celebrant) => celebrant.name),
    template,
    today
  );
  return {
    ...card,
    avatars: celebrants.map((celebrant) => celebrant.avatar),
  };
}

// The card the bot posts, as Discord shows it still, before the lossy
// encoding of its animation: compared pixel by pixel.
function render(celebrants: Celebrant[], template: string | null = null) {
  return renderCelebrationFrame(card(celebrants, template));
}

export default {
  single: () => render(members.slice(0, 1)),
  "custom-message": () =>
    render(
      members.slice(0, 1),
      "Toute l'équipe te souhaite une super journée, {user} !"
    ),
  // 160 characters: cut after two lines.
  "long-custom-message": () =>
    render(
      [longName],
      "Bon anniversaire {user} ! Toute la communauté te souhaite une excellente journée, pleine de surprises, de gâteaux et de bonne humeur, et une très belle année à venir."
    ),
  double: () => render(members.slice(0, 2)),
  triple: () => render(members.slice(0, 3)),
  many: () => render(members),
  // The frames sharp composes after the first, compared pixel by pixel too,
  // then the animation itself, on its frames and weight.
  "animation-fading": () =>
    renderCelebrationFrame(card(members.slice(0, 2)), "fading"),
  "animation-throw": () =>
    renderCelebrationFrame(card(members.slice(0, 2)), "throw"),
  animation: async () =>
    animationOf(await renderCelebrationImage(card(members.slice(0, 2)))),
} satisfies Previews;

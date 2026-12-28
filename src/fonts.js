export const FONT_GROUPS = ['Handwriting', 'Sans Serif', 'Serif', 'Monospace'];

export const FONTS = [
  // Handwriting & Signature
  {
    id: 'my-handwriting',
    name: 'My Handwriting',
    family: 'My Handwriting',
    category: 'Handwriting',
    file: '/fonts/MyHandwriting.ttf',
    lineHeight: 1.32,
  },
  {
    id: 'caveat',
    name: 'Caveat',
    family: 'Caveat',
    category: 'Handwriting',
    file: '/fonts/Caveat-Regular.ttf',
    lineHeight: 1.18,
  },
  {
    id: 'patrick-hand',
    name: 'Patrick Hand',
    family: 'Patrick Hand',
    category: 'Handwriting',
    file: '/fonts/PatrickHand-Regular.ttf',
    lineHeight: 1.22,
  },
  {
    id: 'kalam',
    name: 'Kalam',
    family: 'Kalam',
    category: 'Handwriting',
    file: '/fonts/Kalam-Regular.ttf',
    lineHeight: 1.25,
  },
  {
    id: 'dancing-script',
    name: 'Dancing Script',
    family: 'Dancing Script',
    category: 'Handwriting',
    file: '/fonts/DancingScript-Regular.ttf',
    lineHeight: 1.25,
  },
  {
    id: 'shadows-into-light',
    name: 'Shadows Into Light',
    family: 'Shadows Into Light',
    category: 'Handwriting',
    file: '/fonts/ShadowsIntoLight-Regular.ttf',
    lineHeight: 1.24,
  },
  {
    id: 'indie-flower',
    name: 'Indie Flower',
    family: 'Indie Flower',
    category: 'Handwriting',
    file: '/fonts/IndieFlower-Regular.ttf',
    lineHeight: 1.25,
  },
  {
    id: 'homemade-apple',
    name: 'Homemade Apple',
    family: 'Homemade Apple',
    category: 'Handwriting',
    file: '/fonts/HomemadeApple-Regular.ttf',
    lineHeight: 1.5,
  },
  {
    id: 'sacramento',
    name: 'Sacramento',
    family: 'Sacramento',
    category: 'Handwriting',
    file: '/fonts/Sacramento-Regular.ttf',
    lineHeight: 1.32,
  },

  // Sans Serif
  {
    id: 'inter',
    name: 'Inter',
    family: 'Inter',
    category: 'Sans Serif',
    file: '/fonts/Inter-Regular.ttf',
    boldFile: '/fonts/Inter-Bold.ttf',
    lineHeight: 1.28,
  },
  {
    id: 'poppins',
    name: 'Poppins',
    family: 'Poppins',
    category: 'Sans Serif',
    file: '/fonts/Poppins-Regular.ttf',
    boldFile: '/fonts/Poppins-Bold.ttf',
    lineHeight: 1.32,
  },

  // Serif
  {
    id: 'lora',
    name: 'Lora',
    family: 'Lora',
    category: 'Serif',
    file: '/fonts/Lora-Regular.ttf',
    boldFile: '/fonts/Lora-Bold.ttf',
    italicFile: '/fonts/Lora-Italic.ttf',
    lineHeight: 1.3,
  },
  {
    id: 'playfair',
    name: 'Playfair Display',
    family: 'Playfair Display',
    category: 'Serif',
    file: '/fonts/PlayfairDisplay-Regular.ttf',
    lineHeight: 1.28,
  },

  // Monospace
  {
    id: 'jetbrains-mono',
    name: 'JetBrains Mono',
    family: 'JetBrains Mono',
    category: 'Monospace',
    file: '/fonts/JetBrainsMono-Regular.ttf',
    lineHeight: 1.34,
  },
];

export const DEFAULT_FONT_ID = 'inter';

export function getFontById(id) {
  return FONTS.find((f) => f.id === id) || FONTS[0];
}

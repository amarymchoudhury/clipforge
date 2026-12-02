import type { SubtitleStyle } from './types.ts';

/** Fonts installed in the backend Docker image (see backend/Dockerfile). */
export const SUBTITLE_FONTS = [
  'Montserrat',
  'Roboto',
  'Open Sans',
  'Noto Sans',
  'Liberation Sans',
  'DejaVu Sans',
  'DejaVu Serif',
] as const;

export const SUBTITLE_ANIMATIONS: { value: SubtitleStyle['animation']; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'fade', label: 'Fade' },
  { value: 'pop', label: 'Pop' },
  { value: 'slide_up', label: 'Slide up' },
  { value: 'word_highlight', label: 'Word highlight' },
  { value: 'word_by_word', label: 'Word by word' },
  { value: 'karaoke', label: 'Karaoke sweep' },
  { value: 'glow', label: 'Glow' },
];

const base: Omit<SubtitleStyle, 'theme'> = {
  font_family: 'Open Sans',
  font_size: 64,
  text_color: '#FFFFFF',
  highlight_color: '#FFE600',
  outline_color: '#000000',
  outline_width: 6,
  shadow: false,
  background_color: null,
  background_opacity: 0.6,
  position: 'bottom',
  offset_y: 0,
  animation: 'none',
  uppercase: false,
  words_per_line: 4,
};

export interface SubtitleThemeDef {
  id: string;
  name: string;
  description: string;
  style: SubtitleStyle;
}

function theme(id: string, name: string, description: string, over: Partial<SubtitleStyle>): SubtitleThemeDef {
  return { id, name, description, style: { ...base, ...over, theme: id } };
}

export const SUBTITLE_THEMES: SubtitleThemeDef[] = [
  theme('classic_white', 'Classic White', 'White text with a black outline.', {
    font_family: 'Open Sans', font_size: 62, outline_width: 6, animation: 'none', words_per_line: 5,
  }),
  theme('mrbeast', 'MrBeast Style', 'Huge bold caps with colourful highlighted keywords.', {
    font_family: 'Montserrat', font_size: 88, highlight_color: '#FFE000', outline_width: 11,
    shadow: true, uppercase: true, animation: 'pop', position: 'middle', offset_y: 0.12, words_per_line: 3,
  }),
  theme('minimalist', 'Minimalist', 'Clean, modern white subtitles.', {
    font_family: 'Noto Sans', font_size: 56, highlight_color: '#FFFFFF', outline_width: 3,
    shadow: true, animation: 'fade', words_per_line: 5,
  }),
  theme('podcast', 'Podcast Style', 'Bold subtitles on a dark box with the spoken word highlighted.', {
    font_family: 'Montserrat', font_size: 64, highlight_color: '#2BD9FF', outline_width: 0,
    background_color: '#000000', background_opacity: 0.6, animation: 'word_highlight', words_per_line: 4,
  }),
  theme('cinematic', 'Cinematic', 'Elegant serif subtitles with a gentle fade.', {
    font_family: 'DejaVu Serif', font_size: 54, text_color: '#F5ECD7', highlight_color: '#F5ECD7',
    outline_width: 4, shadow: true, animation: 'fade', words_per_line: 5, offset_y: -0.02,
  }),
  theme('gaming', 'Gaming Style', 'Bright, energetic neon-green caps.', {
    font_family: 'Montserrat', font_size: 74, text_color: '#00FF9C', highlight_color: '#FF2BD6',
    outline_color: '#0B0B20', outline_width: 9, shadow: true, uppercase: true, animation: 'pop', words_per_line: 3,
  }),
  theme('viral', 'Viral Style', 'Large words that appear in sync with speech.', {
    font_family: 'Montserrat', font_size: 92, highlight_color: '#FF3B5C', outline_width: 11,
    uppercase: true, animation: 'word_by_word', position: 'middle', offset_y: 0.12, words_per_line: 3,
  }),
  theme('professional', 'Professional', 'Clean subtitles for educational content.', {
    font_family: 'Open Sans', font_size: 54, highlight_color: '#5BC0FF', outline_width: 0,
    background_color: '#0B1220', background_opacity: 0.78, animation: 'fade', words_per_line: 5,
  }),
  theme('neon', 'Neon', 'Modern glowing text.', {
    font_family: 'Montserrat', font_size: 68, text_color: '#FFFFFF', highlight_color: '#FF4DFF',
    outline_color: '#00E5FF', outline_width: 4, animation: 'glow', words_per_line: 4,
  }),
  theme('karaoke', 'Karaoke', 'Words fill with colour progressively as they are spoken.', {
    font_family: 'Montserrat', font_size: 70, highlight_color: '#FFD60A', outline_width: 8,
    animation: 'karaoke', words_per_line: 4,
  }),
];

export const DEFAULT_THEME_ID = 'classic_white';

export function getTheme(id: string | null | undefined): SubtitleThemeDef {
  return SUBTITLE_THEMES.find((t) => t.id === id) ?? SUBTITLE_THEMES[0]!;
}

/** Resolve the effective style: explicit custom style wins, else the theme preset. */
export function resolveStyle(themeId: string | null | undefined, custom: SubtitleStyle | null | undefined): SubtitleStyle {
  if (custom) return { ...getTheme(custom.theme || themeId).style, ...custom };
  return getTheme(themeId).style;
}

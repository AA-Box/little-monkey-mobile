/** The colors come from the monkey: its ink, the coral behind it, and the peach
 * of its ears. Coral marks one thing on a screen at most. */
export interface Palette {
  canvas: string;
  surface: string;
  raised: string;
  line: string;
  lineStrong: string;
  ink: string;
  muted: string;
  coral: string;
  onCoral: string;
  /** What the person wrote. */
  bubble: string;
  button: string;
  onButton: string;
  good: string;
  warn: string;
  warnSoft: string;
  bad: string;
  badSoft: string;
  /** Lies under the buttons of the system where content scrolls below them. */
  veil: string;
  overlay: string;
}

export const light: Palette = {
  canvas: '#FFFFFF',
  surface: '#F3F5F7',
  raised: '#FFFFFF',
  line: '#E2E6EA',
  lineStrong: '#C6CDD5',
  ink: '#12161C',
  muted: '#5B6571',
  coral: '#FA4650',
  onCoral: '#FFFFFF',
  bubble: '#FFE8DD',
  button: '#12161C',
  onButton: '#FFFFFF',
  good: '#13794A',
  warn: '#8A4A00',
  warnSoft: '#FFF2DB',
  bad: '#BC1C2B',
  badSoft: '#FFECED',
  veil: 'rgba(255,255,255,0.88)',
  overlay: 'rgba(18,22,28,0.38)',
};

export const dark: Palette = {
  canvas: '#12161C',
  surface: '#1B2129',
  raised: '#222A34',
  line: '#2A323D',
  lineStrong: '#46515F',
  ink: '#F0F3F6',
  muted: '#A3ADB9',
  coral: '#FA4650',
  onCoral: '#FFFFFF',
  bubble: '#432F2A',
  button: '#F0F3F6',
  onButton: '#12161C',
  good: '#5DD195',
  warn: '#F6C26B',
  warnSoft: '#352A19',
  bad: '#FF8D94',
  badSoft: '#3B2126',
  veil: 'rgba(18,22,28,0.86)',
  overlay: 'rgba(0,0,0,0.55)',
};

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 36 } as const;

export const radius = { sm: 8, md: 12, lg: 20, xl: 26, round: 999 } as const;

export const fonts = {
  regular: 'AtkinsonHyperlegibleNext_400Regular',
  italic: 'AtkinsonHyperlegibleNext_400Regular_Italic',
  medium: 'AtkinsonHyperlegibleNext_500Medium',
  bold: 'AtkinsonHyperlegibleNext_700Bold',
  mono: 'AtkinsonHyperlegibleMono_400Regular',
} as const;

export const minimumTouchTarget = 48;

/** Text and lists are not wider than this on a tablet or an unfolded phone. */
export const maximumContentWidth = 720;

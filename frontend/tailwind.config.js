/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/**/*.{html,js,svelte,ts}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Archivo Variable', 'Archivo', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono Variable', 'JetBrains Mono', 'monospace'],
      },
      colors: {
        // Egytronic theme: black background, white text, #FF6A00 accent.
        // Keys are kept from the original palette so component classes still work.
        counter: {
          paper: '#000000',
          card: '#0D0D0D',
          cream: '#141414',
          ink: '#FFFFFF',
          orange: '#FF6A00',
          'orange-dark': '#CC5500',
          paid: '#22A06B',
          'paid-dark': '#17845A',
          dinein: '#3B82F6',
          delivery: '#A78BFA',
          line: '#2A2A2A',
          grid: '#1F1F1F',
          dashed: '#3A3A3A',
          tabs: '#1A1A1A',
          muted: '#A3A3A3',
          'muted-2': '#C7C7C7',
          faint: '#7A7A7A',
        },
        // Palette B — "Kitchen/KDS": high-contrast, readable from a few feet away.
        kds: {
          bg: '#0D0F12',
          card: '#1B1F26',
          'card-2': '#22242B',
          'done-bg': '#141C17',
          text: '#F4F6F8',
          dinein: '#3B82F6',
          togo: '#FB7A3C',
          delivery: '#A855F7',
          cooking: '#F5A524',
          ready: '#22C55E',
          late: '#EF4444',
          muted: '#9AA4B2',
          'muted-2': '#7F8A99',
          border: '#2B313A',
          strike: '#3A4150',
        },
      },
    },
  },
  plugins: [],
};

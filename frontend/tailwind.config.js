/** @type {import('tailwindcss').Config} */

// ─────────────────────────────────────────────────────────────────────────────
// Design system do GestRest (redesign dez/2026).
//
// As paletas `gray`, `green`, `yellow`, `amber`, `red` e `blue` são SOBRESCRITAS aqui
// de propósito: o sistema inteiro já usa essas classes (bg-gray-50, text-green-600...),
// então trocar os tons aqui harmoniza todas as telas de uma vez — neutros levemente
// quentes e cores de status menos saturadas, cada uma com um significado só:
//   green = deu certo / pago / disponível   yellow|amber = atenção / em preparo
//   red   = crítico / cancelado / atrasado  blue = informação / entrega
// Os tokens semânticos (primary, surface, line...) ficam em index.css como variáveis.
// ─────────────────────────────────────────────────────────────────────────────

const gray = {
  50: '#F7F7F5',
  100: '#F0F0ED',
  200: '#E4E4E0',
  300: '#D2D2CC',
  400: '#A6A6A0',
  500: '#75756F',
  600: '#5A5A55',
  700: '#41413D',
  800: '#2A2A27',
  900: '#1B1B19',
  950: '#121211',
};

export default {

  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        gray,
        neutral: gray,
        green: {
          50: '#F0F7F2', 100: '#DCEDE1', 200: '#BCDDC6', 300: '#8FC5A0', 400: '#5EA675',
          500: '#3D8A57', 600: '#2F7447', 700: '#275D3B', 800: '#204A30', 900: '#1A3B27',
        },
        yellow: {
          50: '#FCF7EC', 100: '#F8ECCF', 200: '#F0D89C', 300: '#E6BF63', 400: '#DAA63B',
          500: '#C58C24', 600: '#A6711B', 700: '#85571A', 800: '#6B461A', 900: '#573A18',
        },
        amber: {
          50: '#FCF7EC', 100: '#F8ECCF', 200: '#F0D89C', 300: '#E6BF63', 400: '#DAA63B',
          500: '#C58C24', 600: '#A6711B', 700: '#85571A', 800: '#6B461A', 900: '#573A18',
        },
        red: {
          50: '#FCF2F1', 100: '#F8E0DE', 200: '#F0C2BE', 300: '#E39890', 400: '#D26B61',
          500: '#BE4A3F', 600: '#A63B31', 700: '#8A3029', 800: '#712926', 900: '#5E2523',
        },
        blue: {
          50: '#F0F5FA', 100: '#DDE8F3', 200: '#BCD2E7', 300: '#8FB3D4', 400: '#5F8FBE',
          500: '#3F73A6', 600: '#325D8A', 700: '#2A4C70', 800: '#243F5C', 900: '#1F354C',
        },
        // Cor principal. Valores via CSS var: o painel usa o verde-petróleo do GestRest
        // e o site público troca pela cor do restaurante (ver lib/publicBrand.ts) só
        // sobrescrevendo as variáveis num wrapper. DEFAULT/500 em canais RGB pra aceitar
        // modificador de opacidade (bg-brand/10).
        brand: {
          DEFAULT: 'rgb(var(--brand-rgb) / <alpha-value>)',
          50: 'var(--brand-50, #EEF5F3)',
          100: 'var(--brand-100, #D3E7E2)',
          500: 'rgb(var(--brand-rgb) / <alpha-value>)',
          600: 'var(--brand-600, #0B4A44)',
          700: 'var(--brand-700, #083733)',
        },
        // Tokens semânticos do design system (ver index.css).
        primary: {
          DEFAULT: 'rgb(var(--gr-primary) / <alpha-value>)',
          hover: 'rgb(var(--gr-primary-hover) / <alpha-value>)',
          soft: 'rgb(var(--gr-primary-soft) / <alpha-value>)',
        },
        ink: {
          DEFAULT: 'rgb(var(--gr-ink) / <alpha-value>)',
          soft: 'rgb(var(--gr-ink-soft) / <alpha-value>)',
          line: 'rgb(var(--gr-ink-line) / <alpha-value>)',
        },
        surface: {
          DEFAULT: 'rgb(var(--gr-surface) / <alpha-value>)',
          muted: 'rgb(var(--gr-bg) / <alpha-value>)',
        },
        line: 'rgb(var(--gr-line) / <alpha-value>)',
        success: 'rgb(var(--gr-success) / <alpha-value>)',
        warning: 'rgb(var(--gr-warning) / <alpha-value>)',
        danger: 'rgb(var(--gr-danger) / <alpha-value>)',
        info: 'rgb(var(--gr-info) / <alpha-value>)',
      },
      fontFamily: {
        sans: ['Geist', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['"Geist Mono"', 'ui-monospace', 'monospace'],
        // Site público do cliente (visual "Fresco"): títulos e texto.
        display: ['"Bricolage Grotesque"', 'system-ui', 'sans-serif'],
        cliente: ['"DM Sans"', 'system-ui', 'sans-serif'],
      },
      fontSize: {
        '2xs': ['11px', '16px'],
      },
      borderRadius: {
        DEFAULT: '6px',
        md: '6px',
        lg: '8px',
        xl: '10px',
      },
      boxShadow: {
        sm: '0 1px 2px rgb(20 24 22 / 0.05)',
        DEFAULT: '0 1px 3px rgb(20 24 22 / 0.07), 0 1px 2px rgb(20 24 22 / 0.04)',
        pop: '0 8px 24px -6px rgb(20 24 22 / 0.18), 0 2px 6px rgb(20 24 22 / 0.06)',
      },
    },
  },
  plugins: [],
};

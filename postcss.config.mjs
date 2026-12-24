/** @type {import('postcss-load-config').Config} */
const config = {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
    './postcss-older-browsers.cjs': {},
  },
};

export default config;

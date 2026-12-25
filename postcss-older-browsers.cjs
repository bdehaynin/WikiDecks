/**
 * Browsers from before 2023 drop a declaration they cannot read: windows lost their maximum height
 * (`dvh`, Chrome 108, Safari 15.4) and see-through panels their background (`color-mix`, Chrome 111,
 * Safari 16.2). This writes a plainer value just before each one, which newer browsers override.
 */
const SEE_THROUGH = /color-mix\(in srgb,\s*(var\(--[\w-]+\)) calc\([^()]*\),\s*transparent\)/g;

function plainer(value) {
  return value
    .replace(/(\d)dvh\b/g, '$1vh')
    .replace(SEE_THROUGH, (whole, color) => (/calc\(0 /.test(whole) ? 'transparent' : color));
}

module.exports = () => ({
  postcssPlugin: 'older-browsers',
  OnceExit(root) {
    root.walkDecls((declaration) => {
      if (declaration.prop.startsWith('--') && !declaration.prop.startsWith('--tw-gradient'))
        return;
      const value = plainer(declaration.value);
      if (value === declaration.value) return;
      const before = declaration.prev();
      // The stylesheet already gives its own fallback.
      if (before && before.type === 'decl' && before.prop === declaration.prop) return;
      declaration.cloneBefore({ value });
    });
  },
});
module.exports.postcss = true;

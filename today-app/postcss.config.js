// Tailwind v4 registers its internal variables with @property, which causes rendering
// issues in Electron, so those rules are replaced. Their initial values must be kept as
// plain declarations: without them border, shadow, ring and transform utilities are invalid.

/** @type {import('postcss').PluginCreator<void>} */
const replaceAtProperty = () => ({
  postcssPlugin: 'replace-at-property',
  OnceExit(root, { AtRule, Rule, Declaration }) {
    const defaults = new Rule({ selector: '*, ::before, ::after, ::backdrop' })

    root.walkAtRules('property', (atRule) => {
      atRule.walkDecls('initial-value', (decl) => {
        defaults.append(new Declaration({ prop: atRule.params.trim(), value: decl.value }))
      })
      atRule.remove()
    })

    if (defaults.nodes?.length) {
      // 'properties' is Tailwind's lowest-priority layer, so every utility overrides these
      const layer = new AtRule({ name: 'layer', params: 'properties' })
      layer.append(defaults)
      root.prepend(layer)
    }
  }
})
replaceAtProperty.postcss = true

export default {
  plugins: [
    replaceAtProperty()
  ]
}

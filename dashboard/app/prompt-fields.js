// Signed spans reference the unchanged role string. Zero marks a join inserted by the editor.
(function () {
  function fields(config) {
    const role = config.role || '';
    const layout = config.promptLayout;
    let offset = 0, persona = '', rules = '';
    if (Array.isArray(layout) && layout.length <= 2048) {
      for (const span of layout) {
        if (!Number.isSafeInteger(span)) break;
        if (!span && role.slice(offset, offset + 2) !== '\n\n') break;
        const length = span ? Math.abs(span) : 2;
        const text = role.slice(offset, offset + length);
        if (span > 0) persona += text;
        if (span < 0) rules += text;
        offset += length;
      }
      if (offset === role.length && (role.length === 0 || offset > 0)) return {persona, rules};
    }
    return {persona:role, rules:''};
  }

  const normal = text => text.replace(/\r\n?/g, '\n');
  function edit(config, persona, rules) {
    const old = fields(config);
    if (normal(old.persona) === persona) persona = old.persona;
    if (normal(old.rules) === rules) rules = old.rules;
    if (old.persona === persona && old.rules === rules)
      return {role:config.role || '', promptLayout:config.promptLayout};
    const separator = persona && rules ? '\n\n' : '';
    const role = persona + separator + rules;
    if (role.length > 200000) throw Error('两栏提示词合计不能超过200,000字符');
    const promptLayout = [];
    if (persona) promptLayout.push(persona.length);
    if (separator) promptLayout.push(0);
    if (rules) promptLayout.push(-rules.length);
    return {role, promptLayout};
  }

  const api = {fields, edit, normal};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.WendiPromptFields = api;
})();
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../painel-core.js'), 'utf8');
for (const falha of ['resposta', 'conexao']) {
  test(`Capacidade indisponível remove a barra e a cor anteriores após falha de ${falha}`, async () => {
    const classes = new Set(['cap-disp']);
    const elements = new Map();
    const element = id => {
      if (!elements.has(id)) elements.set(id, { textContent: 'Anterior', style: { width: '70%' }, classList: { remove: (...names) => names.forEach(n => classes.delete(n)) } });
      return elements.get(id);
    };
    const context = vm.createContext({ document: { getElementById: element },
      obterCapacidade_: () => falha === 'conexao' ? Promise.reject(new Error('Sem conexão')) : Promise.resolve({ ok: false, erro: 'Sem equipe' }) });
    const helper = source.indexOf('function exibirCapacidadeIndisponivel_(');
    const start = helper >= 0 ? helper : source.indexOf('function carregarCapacidade()');
    vm.runInContext(source.slice(start, source.indexOf('var capacidadeDia')), context);
    context.carregarCapacidade();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(element('kv-cap').textContent, 'N/D');
    assert.equal(element('kv-cap-bar').style.width, '0%');
    assert.equal(classes.has('cap-disp'), false);
  });
}

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const PainelLogic = require('../painel-logic.js');
const source = fs.readFileSync(require.resolve('../painel-core.js'), 'utf8');
const start = source.indexOf('function applyFilters()');
const end = source.indexOf('// ════════════════════════════════════════════════════════════════', start);
for (const mobile of [false, true]) {
  test(`Filtro com lista vazia atualiza indicadores no ${mobile ? 'celular' : 'desktop'}`, () => {
    const elements = new Map();
    const element = id => { if (!elements.has(id)) elements.set(id, { value: 'Livros', textContent: 'antigo' }); return elements.get(id); };
    const context = vm.createContext({
      PainelLogic, DATA: [{ num: 'P1', nome: 'Livros em fila', status: 'fila', modalidade: 'CD', inicio: 0, fim: 5 }],
      activeModal: 'CD', activeMobModal: 'cd', activeStatus: '', activeAno: '', ANO_BASE: 2026,
      isMobile: () => mobile, document: { getElementById: element },
      render: () => {}, renderMobileList: () => {}, renderVazio: () => {}
    });
    vm.runInContext(source.slice(start, end), context);
    context.applyFilters();
    assert.equal(element('kv-plan').textContent, 1);
    assert.equal(element('kv-conc').textContent, '——');
    assert.equal(element('kv-and').textContent, '——');
  });
}

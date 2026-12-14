const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../painel-firestore.js');
const etapa = (ordem, fase, status) => ({ processoId: 'P1', ordem, fase, status, etapa: fase === 'Externa' ? 'Fase externa' : 'ETP' });
const equipe = [{ nome: 'Ana', outrosFixo: 2 }];
const cargas = [{ processoId: 'P1', servidor: 'ana', fase: 'Interna', ativo: true, p1: 5 }];
test('Capacidade pública exclui carga de inexigibilidade concluída com status histórico externo', () => {
  const etapas = [
    { ...etapa(4, 'Interna', 'Em andamento'), etapa: 'IRP' },
    etapa(7, 'Interna', 'Concluída'), etapa(8, 'Externa', 'Não iniciada')
  ];
  const processos = [{ id: 'P1', modalidade: 'Contratação Direta', tipoCD: 'Inexigibilidade', d0: '2026-01-01' }];
  assert.equal(P.construirProcessos(processos, etapas).processos[0].execucao, 100);
  assert.equal(P.construirCapacidadeInterna(cargas, etapas, equipe, processos).totalPts, 2);
});
test('Capacidade pública preserva carga externa aplicável e ordena etapas sem alterar a entrada', () => {
  const etapas = [etapa(2, 'Interna', 'Não iniciada'), etapa(1, 'Interna', 'Concluída'), etapa(8, 'Externa', 'Não iniciada')];
  const antes = JSON.stringify(etapas);
  assert.equal(P.construirCapacidadeInterna(cargas, etapas, equipe, [{ id: 'P1', modalidade: 'Pregão Eletrônico' }]).totalPts, 7);
  assert.equal(JSON.stringify(etapas), antes);
});
test('Carga de servidor removido não infla o KPI público de capacidade', () => {
  const cargaOrfa = { ...cargas[0], servidor: 'Bruno' };
  assert.equal(P.construirCapacidadeInterna([cargaOrfa], [etapa(1, 'Interna', 'Em andamento')], equipe).totalPts, 2);
});

test('Etapas todas inaplicáveis não geram ocupação pública', () => {
  const etapas = [{ ...etapa(4, 'Interna', 'Não iniciada'), etapa: 'IRP' }];
  const processos = [{ id: 'P1', modalidade: 'Pregão Eletrônico', temIrp: false }];
  assert.equal(P.construirCapacidadeInterna(cargas, etapas, equipe, processos).totalPts, 2);
});

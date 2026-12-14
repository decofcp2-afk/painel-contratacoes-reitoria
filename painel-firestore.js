/* ════════════════════════════════════════════════════════════════════════
 * painel-firestore.js — Fase 3 (leitura direta do Firestore)
 *
 * Reproduz no navegador a transformação que o Apps Script fazia em getDados()
 * (route=painel.dados), lendo as coleções `processos` e `etapas` do Firestore
 * em vez de chamar o Apps Script. A SAÍDA é idêntica em forma à de painel.dados,
 * então o render() do index.html não muda.
 *
 * MODO_CONTAGEM_PRAZOS = 'corridos' (igual ao Code.gs): a contagem de dias é de
 * calendário, sem feriados — por isso a coleção `calendario` não é necessária aqui.
 *
 * A capacidade (KPI) continua vindo do Apps Script por enquanto.
 * ════════════════════════════════════════════════════════════════════════ */
(function (root) {
  'use strict';

  var ANO_BASE = 2026;
  var MOS = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];

  // ── Datas ──────────────────────────────────────────────────────────────
  // Aceita: Date, Firestore Timestamp (.toDate()) ou string ISO.
  // Normaliza para uma data local à meia-noite usando os componentes UTC,
  // evitando o shift de fuso (mesma correção do parseDateValue do Code.gs).
  function parseTs(v) {
    if (!v) return null;
    var d = null;
    if (v instanceof Date) d = v;
    else if (typeof v.toDate === 'function') d = v.toDate();  // Firestore Timestamp
    else { d = new Date(String(v)); }
    if (!d || isNaN(d.getTime())) return null;
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  }

  function dateToMonthIdx(d) {
    if (!d || isNaN(d.getTime())) return null;
    return (d.getFullYear() - ANO_BASE) * 12 + d.getMonth();
  }

  function absToLabel(idx) {
    if (idx === null || idx === undefined) return '—';
    var y = ANO_BASE + Math.floor(idx / 12);
    return MOS[((idx % 12) + 12) % 12] + '/' + y;
  }

  function isoLocal(d) {
    return d.getFullYear() + '-' +
      String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
  }

  // corridos: soma dias de calendário
  function adicionarDias(dataBase, qtdDias) {
    var dc = new Date(dataBase.getTime());
    if (qtdDias > 0) dc.setDate(dc.getDate() + qtdDias);
    return dc;
  }

  // corridos: diferença em dias de calendário (b - a)
  function contarDias(dataA, dataB) {
    var a = new Date(dataA.getTime()); a.setHours(0, 0, 0, 0);
    var b = new Date(dataB.getTime()); b.setHours(0, 0, 0, 0);
    return Math.round((b.getTime() - a.getTime()) / 86400000);
  }

  function normalizeStatus(s) {
    if (!s) return 'planejamento';
    var lower = String(s).toLowerCase().trim().normalize('NFD').replace(/[̀-ͯ]/g, '');
    var map = {
      'em andamento': 'andamento',
      'concluida': 'ok',
      'nao iniciada': 'planejamento',
      'nao se aplica': 'naoaplica',
      'planejamento': 'planejamento',
      'em planejamento': 'planejamento',
      'pendente': 'pendente',
      'aguardando requisitante': 'aguardando',
      'paralisado': 'paralisado',
      'suspenso': 'paralisado',
      'atrasado': 'atrasado'
    };
    if (lower.indexOf('conclu') >= 0) return 'ok';
    if (lower.indexOf('andament') >= 0) return 'andamento';
    if (lower.indexOf('aguard') >= 0) return 'aguardando';
    if (lower.indexOf('paralis') >= 0 || lower.indexOf('suspens') >= 0) return 'paralisado';
    if (lower.indexOf('atras') >= 0) return 'atrasado';
    return map[lower] || 'planejamento';
  }

  function modalAbrev(m) {
    var n = String(m || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (/prego|pregao/.test(n)) return 'PE';
    if (/direta|dispensa|inexig/.test(n)) return 'CD';
    if (/concorr/.test(n)) return 'CC';
    return 'PE';
  }

  // Derivação compartilhada pelo cronograma e pelo cálculo da capacidade.
  function etapasEfetivas(p, etapas) {
    var temIRP = p.temIrp === true || _capNormText(p.temIrp) === 'sim';
    var tipoNorm = _capNormText(p.tipoCD);
    var ehCD = modalAbrev(p.modalidade) === 'CD';
    var adesao = ehCD && tipoNorm.indexOf('adesao') >= 0;
    var semFaseExterna = ehCD && tipoNorm.indexOf('dispensa') < 0;
    return (etapas || []).map(function(e) {
      var et = Object.assign({}, e);
      var n = _capNormText(et.etapa);
      var irp = n.indexOf('irp') >= 0;
      var minuta = n.indexOf('minuta') >= 0;
      var versao = n.indexOf('versao final') >= 0;
      var externa = n.indexOf('fase externa') >= 0;
      var gerenciada = irp || minuta || versao || externa;
      var naoAplica = (irp && (!temIRP || adesao))
        || (adesao && (minuta || versao)) || (externa && semFaseExterna);
      var st = normalizeStatus(et.status);
      if (_capIsRetornoFilaMotivo(et.motivoAtraso)) {
        if (st === 'naoaplica') et.status = 'Não iniciada';
      } else if (st !== 'ok') {
        if (naoAplica) et.status = 'Não se aplica';
        else if (gerenciada && st === 'naoaplica') et.status = 'Não iniciada';
      }
      if (ehCD && (n.indexOf('adequac') >= 0 || n.indexOf('procuradoria') >= 0)) {
        et.etapa = _capNormText(p.procuradoria) === 'nao' || p.procuradoria === false
          ? 'Adequações finais dos documentos'
          : 'Adequações finais dos documentos e envio à Procuradoria';
      }
      return et;
    });
  }

  // ── Transformação principal (espelha getDados do Code.gs) ───────────────
  // processosRaw / etapasRaw: documentos crus do Firestore (campos da migração).
  function construirProcessos(processosRaw, etapasRaw) {
    var etapasPorProc = {};
    (etapasRaw || []).forEach(function (e) {
      var pid = String(e.processoId || '').trim();
      if (!pid) return;
      (etapasPorProc[pid] = etapasPorProc[pid] || []).push(e);
    });
    Object.keys(etapasPorProc).forEach(function (pid) {
      etapasPorProc[pid].sort(function (a, b) {
        return Number(a.ordem || 0) - Number(b.ordem || 0);
      });
    });

    var filaCursor = new Date();
    filaCursor.setHours(0, 0, 0, 0);
    filaCursor = new Date(filaCursor.getFullYear(), filaCursor.getMonth() + 1, 1);

    var resultado = (processosRaw || []).map(function (p) {
      var pid = String(p.id || p._id || '').trim();
      var suapNum = String(p.suap || '').trim();
      var modal = String(p.modalidade || '').trim();
      var linkSuap = String(p.linkSuap || '#').trim();
      var temIRP = p.temIrp === true || _capNormText(p.temIrp) === 'sim';
      var tipoCD = String(p.tipoCD || '').trim();  // subtipo da CD: Adesão, Dispensa com/sem disputa, Inexigibilidade

      var d0 = parseTs(p.d0);
      var d0Simulado = false;
      if (!d0) { d0 = new Date(filaCursor.getTime()); d0Simulado = true; }

      var etps = etapasEfetivas(p, etapasPorProc[pid]);
      if (!etps.length) return null;

      var etpsFiltradas = etps.filter(function (e) {
        var nomeEtapa = String(e.etapa || '').toLowerCase().trim();
        if (nomeEtapa.indexOf('assinatura') >= 0 || nomeEtapa.indexOf('arp') >= 0) return false;
        if (normalizeStatus(String(e.status || '').trim()) === 'naoaplica') return false;
        return true;
      });

      var cursor = new Date(d0.getTime());

      var etapasCalc = etpsFiltradas.map(function (e) {
        var nome = String(e.etapa || '').trim();
        var base = parseInt(e.prazoDias, 10) || 0;
        var motivo = String(e.motivoAtraso || '').trim();
        var status = normalizeStatus(String(e.status || '').trim());
        var agente = String(e.agente || '').trim();
        var fase = String(e.fase || '').trim();
        var dataRealizacao = (status === 'ok' && e.dataRealizacao) ? parseTs(e.dataRealizacao) : null;

        var ini = new Date(cursor.getTime());
        var naoAplica = status === 'naoaplica';
        var fimSemAtraso = adicionarDias(new Date(ini.getTime()), naoAplica ? 0 : base);

        // diffDias: diferença (em dias corridos) entre a data real de conclusão
        // e o fim previsto. Negativo = concluído adiantado; positivo = atrasado.
        var diffDias = 0;
        if (dataRealizacao && base > 0) {
          diffDias = contarDias(fimSemAtraso, dataRealizacao);
        }
        var atraso = diffDias > 0 ? diffDias : 0;
        var adiantamento = diffDias < 0 ? -diffDias : 0;

        if (dataRealizacao && base > 0) {
          cursor = new Date(dataRealizacao.getTime());
        } else if (!naoAplica) {
          cursor = adicionarDias(new Date(cursor.getTime()), base + atraso);
        }
        var fim = new Date(cursor.getTime());

        var prazoIni = dateToMonthIdx(ini);
        var prazoFimBase = dateToMonthIdx(fimSemAtraso);
        var prazoFim = dateToMonthIdx(fim);
        // real_fim reflete a data real de conclusão nos dois sentidos: quando há
        // atraso a barra real estende além do baseline; quando há adiantamento
        // ela recua antes do baseline, mostrando a situação real também quando o
        // processo foi mais rápido que o previsto.
        var realFim = dataRealizacao ? prazoFim : prazoFimBase;

        return {
          nome: nome, agente: agente, fase: fase, status: status,
          prazo_ini: prazoIni, prazo_fim: prazoFimBase,
          real_ini: prazoIni, real_fim: realFim,
          dias: atraso, adiantamento: adiantamento, motivo: motivo,
          realizacao_iso: dataRealizacao ? isoLocal(dataRealizacao) : null,
          ini_iso: isoLocal(ini),
          fim_iso: isoLocal(fimSemAtraso),
          fim_real_iso: isoLocal(fim)
        };
      });

      var todosIni = etapasCalc.map(function (e) { return e.prazo_ini; }).filter(function (x) { return x !== null; });
      var todosFim = etapasCalc.map(function (e) { return e.real_fim !== null ? e.real_fim : e.prazo_fim; }).filter(function (x) { return x !== null; });
      var inicio = todosIni.length ? Math.min.apply(null, todosIni) : 0;
      var fim2 = todosFim.length ? Math.max.apply(null, todosFim) : 0;

      var concluidas = etapasCalc.filter(function (e) { return e.status === 'ok'; }).length;
      var execucao = etapasCalc.length ? Math.round((concluidas / etapasCalc.length) * 100) : 0;

      var temAtrasada = etapasCalc.some(function (e) { return e.dias > 0; });
      var temAndamento = etapasCalc.some(function (e) { return e.status === 'andamento'; });
      var temAguardando = etapasCalc.some(function (e) { return e.status === 'aguardando'; });
      var temParalisado = etapasCalc.some(function (e) { return e.status === 'paralisado'; });
      var statusBase = normalizeStatus(String(p.status || '').trim());
      // Devolvido à fila: etapa com status 'retornado' OU motivo "retorno para fila:".
      // O status da etapa é preservado (ex.: "Em andamento"), então o sinal confiável
      // é o motivo. Retornados não contam como andamento — viram status 'fila'.
      var temRetorno = etps.some(function (e) {
        var st = String(e.status || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
        var mt = String(e.motivoAtraso || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
        return (st.indexOf('retorn') >= 0 && st.indexOf('fila') >= 0) || mt.indexOf('retorno para fila:') === 0;
      });
      var statusGeral;
      if (temRetorno) statusGeral = 'fila';
      else if (d0Simulado) statusGeral = 'planejamento';
      else if (execucao === 100) statusGeral = 'ok';
      else if (temAtrasada) statusGeral = 'atrasado';
      else if (temAguardando) statusGeral = 'aguardando';
      else if (temParalisado) statusGeral = 'paralisado';
      else if (temAndamento) statusGeral = 'andamento';
      else if (statusBase === 'planejamento') statusGeral = 'planejamento';
      else statusGeral = statusBase || 'planejamento';

      var motivos = etapasCalc
        .filter(function (e) { return e.status === 'ok' && e.dias > 0 && e.motivo; })
        .map(function (e) { return e.motivo; });
      var motivoProc = motivos.length ? motivos[motivos.length - 1] : '';

      var procIniIso = etapasCalc.length ? etapasCalc[0].ini_iso : null;
      var procFimIso = etapasCalc.length ? etapasCalc[etapasCalc.length - 1].fim_real_iso : null;

      return {
        id: pid, num: suapNum || pid, pid: pid,
        nome: String(p.objeto || pid).trim(),
        status: statusGeral,
        inicio: inicio, fim: fim2,
        ini_iso: procIniIso, fim_iso: procFimIso,
        d0_simulado: d0Simulado,
        execucao: execucao,
        previsao: absToLabel(fim2),
        suap: linkSuap || '#',
        motivo: motivoProc,
        modalidade: modalAbrev(modal),
        tipoCD: modalAbrev(modal) === 'CD' ? tipoCD : '',
        temIRP: temIRP,
        etapas: etapasCalc
      };
    }).filter(function (p) { return p !== null && p.etapas.length > 0; });

    return { processos: resultado, geradoEm: new Date().toISOString() };
  }

  // IDs de unidade são slugs (fs_criarUnidade). Qualquer outro caractere —
  // em especial "/" — faz doc() lançar erro síncrono; como o valor era
  // persistido ANTES de validar, um link malformado (?u=a/b) quebrava o
  // painel em TODAS as visitas seguintes daquele navegador. Sanitizar aqui
  // também "cura" um localStorage já contaminado.
  function _slugUnidade(v) {
    return String(v == null ? '' : v).trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
  }

  // Unidade alvo (prioridade): ?u= na URL (link direto, e persiste) → última
  // unidade escolhida (localStorage) → config → reitoria-sel.
  function _unidadeId() {
    try {
      var u = _slugUnidade(new URLSearchParams(root.location.search).get('u'));
      if (u) { try { root.localStorage.setItem('painel_unidade', u); } catch (e) {} return u; }
      var ls = _slugUnidade(root.localStorage.getItem('painel_unidade'));
      if (ls) return ls;
    } catch (e) {}
    return (root.PAINEL_CONFIG && root.PAINEL_CONFIG.unidadeId) || 'reitoria-sel';
  }

  // Lista as unidades cadastradas (para o seletor público).
  function listarUnidades() {
    var cfg = (root.PAINEL_CONFIG && root.PAINEL_CONFIG.firebase) || null;
    if (!cfg || !root.firebase) return Promise.reject(new Error('Firebase nao configurado.'));
    if (!root.firebase.apps || !root.firebase.apps.length) root.firebase.initializeApp(cfg);
    return root.firebase.firestore().collection('unidades').get().then(function (snap) {
      return snap.docs.map(function (d) {
        var o = d.data();
        return { id: d.id, nome: o.nome || d.id, sigla: o.sigla || '', ativo: o.ativo !== false };
      }).sort(function (a, b) {
        if (a.id === 'reitoria-sel') return -1; if (b.id === 'reitoria-sel') return 1; // Reitoria primeiro
        return String(a.nome).localeCompare(String(b.nome), 'pt-BR');
      });
    });
  }

  // ── Dados cadastrais da unidade atual (rodapé do painel) ────────────────
  // Lê o doc unidades/{id} e devolve nome/sigla/e-mail institucional/endereço.
  // O e-mail e o endereço são editados no App Gestão (aba Configurações →
  // "Dados da unidade") e refletidos aqui ao trocar de unidade.
  function carregarDadosUnidade() {
    var cfg = (root.PAINEL_CONFIG && root.PAINEL_CONFIG.firebase) || null;
    if (!cfg || !root.firebase) return Promise.reject(new Error('Firebase nao configurado.'));
    if (!root.firebase.apps || !root.firebase.apps.length) root.firebase.initializeApp(cfg);
    return root.firebase.firestore().collection('unidades').doc(_unidadeId()).get().then(function (snap) {
      var o = (snap && snap.exists) ? snap.data() : {};
      return {
        id: _unidadeId(),
        nome: o.nome || '',
        sigla: o.sigla || '',
        emailInstitucional: o.emailInstitucional || '',
        endereco: o.endereco || ''
      };
    });
  }

  // ── Leitura do Firestore (navegador, SDK compat) ────────────────────────
  function carregar() {
    var cfg = (root.PAINEL_CONFIG && root.PAINEL_CONFIG.firebase) || null;
    if (!cfg || !root.firebase) {
      return Promise.reject(new Error('Firebase nao configurado.'));
    }
    if (!root.firebase.apps || !root.firebase.apps.length) {
      root.firebase.initializeApp(cfg);
    }
    var db = root.firebase.firestore();
    var base = db.collection('unidades').doc(_unidadeId());
    return Promise.all([
      base.collection('processos').get(),
      base.collection('etapas').get()
    ]).then(function (snaps) {
      var procs = snaps[0].docs.map(function (d) { var o = d.data(); o._id = d.id; return o; });
      var etps = snaps[1].docs.map(function (d) { var o = d.data(); o._id = d.id; return o; });
      return construirProcessos(procs, etps);
    });
  }

  // ── Visão Geral do Diretor: KPIs consolidados de TODAS as unidades ───────
  // Lê a coleção `unidades` e, para cada uma, computa os KPIs no cliente
  // reaproveitando construirProcessos (mesma lógica do painel, inclui 'fila').
  // (Futuro: ler de unidades/{u}/resumo/atual via collectionGroup p/ custo fixo.)
  function carregarVisaoGeral() {
    var cfg = (root.PAINEL_CONFIG && root.PAINEL_CONFIG.firebase) || null;
    if (!cfg || !root.firebase) return Promise.reject(new Error('Firebase nao configurado.'));
    if (!root.firebase.apps || !root.firebase.apps.length) root.firebase.initializeApp(cfg);
    var db = root.firebase.firestore();
    return db.collection('unidades').get().then(function (unids) {
      var tarefas = unids.docs.map(function (ud) {
        var u = ud.data(); u._id = ud.id;
        var base = db.collection('unidades').doc(ud.id);
        return Promise.all([
          base.collection('processos').get(),
          base.collection('etapas').get()
        ]).then(function (s) {
          var procs = s[0].docs.map(function (d) { var o = d.data(); o._id = d.id; return o; });
          var etps = s[1].docs.map(function (d) { var o = d.data(); o._id = d.id; return o; });
          var ps = construirProcessos(procs, etps).processos;
          function conta(fn) { return ps.filter(fn).length; }
          var concl = conta(function (p) { return p.status === 'ok' || p.execucao === 100; });
          var atras = conta(function (p) { return p.status === 'atrasado' && p.execucao < 100; });
          var fila = conta(function (p) { return p.status === 'fila' || p.status === 'planejamento'; });
          var andam = conta(function (p) { return (p.status === 'andamento' || p.status === 'aguardando' || p.status === 'paralisado' || (p.status === 'atrasado' && p.execucao < 100)); });
          var execM = ps.length ? Math.round(ps.reduce(function (a, p) { return a + (p.execucao || 0); }, 0) / ps.length) : 0;
          return {
            id: ud.id, nome: u.nome || ud.id, sigla: u.sigla || '', ativo: u.ativo !== false,
            totalProcessos: ps.length, andamento: andam, atrasados: atras,
            fila: fila, concluidos: concl, execucaoMedia: execM
          };
        }).catch(function () {
          return { id: ud.id, nome: u.nome || ud.id, sigla: u.sigla || '', ativo: u.ativo !== false,
            totalProcessos: 0, andamento: 0, atrasados: 0, fila: 0, concluidos: 0, execucaoMedia: 0, erro: true };
        });
      });
      return Promise.all(tarefas);
    });
  }

  // ── Capacidade do setor (POR UNIDADE) ───────────────────────────────────
  // Antes a capacidade vinha de uma rota global do Apps Script, que lia uma
  // única planilha (a da Reitoria). Resultado: TODAS as unidades exibiam o
  // mesmo percentual — São Cristóvão I aparecia como 100% mesmo sem ninguém
  // responsável pelos processos. Agora cada unidade calcula a própria
  // capacidade a partir de suas coleções `cargas`/`servidores`/`etapas`,
  // espelhando a FASE INTERNA do AppSEL (appsel-firestore.js).
  function _capNormText(s) { return String(s || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
  function _capNum(v) { if (typeof v === 'number') return v; return parseFloat(String(v || '0').replace(',', '.')) || 0; }
  function _capRound1(n) { return Math.round((n || 0) * 10) / 10; }
  function _capNormStatus(s) {
    if (!s) return 'pendente';
    var n = _capNormText(s);
    if (n.indexOf('conclu') >= 0) return 'ok';
    if (n.indexOf('andament') >= 0) return 'andamento';
    if (n.indexOf('atras') >= 0) return 'atrasado';
    if (n.indexOf('aguard') === 0) return 'aguardando';
    if (n.indexOf('parali') === 0 || n.indexOf('suspen') === 0) return 'paralisado';
    if (n.indexOf('retornado') >= 0 && n.indexOf('fila') >= 0) return 'retornado';
    if (n === 'nao se aplica' || n === 'n/a') return 'na';
    return 'pendente';
  }
  function _capIsRetornoFilaMotivo(m) { return _capNormText(m).indexOf('retorno para fila:') === 0; }
  function _capIsEtapaContratual(fase, nome) {
    var f = _capNormText(fase), n = _capNormText(nome);
    return f.indexOf('contrat') >= 0 || n.indexOf('assinatura contrato') >= 0 ||
      n.indexOf('ata (arp)') >= 0 || n.indexOf('gestao contratual') >= 0;
  }
  // procConcluido + faseCorrente por processo (espelha _capFasesProc do AppSEL).
  function _capFasesProc(etapasRaw) {
    var acc = {}, aplicavel = {};
    (etapasRaw || []).slice().sort(function(a, b) {
      return Number(a.ordem || 0) - Number(b.ordem || 0);
    }).forEach(function (e) {
      var pid = String(e.processoId || '').trim();
      if (!pid) return;
      if (!aplicavel[pid]) aplicavel[pid] = {};
      if (_capIsEtapaContratual(e.fase, e.etapa)) return;
      var st = _capNormStatus(e.status);
      if (st === 'na') return;
      var kind = _capNormText(e.fase).indexOf('ext') >= 0 ? 'ext' : 'int';
      aplicavel[pid][kind] = true;
      if (!acc[pid]) acc[pid] = { total: 0, ok: 0, ativa: '', pend: '', pendPosOk: '' };
      acc[pid].total++;
      if (st === 'ok') acc[pid].ok++;
      else if (['andamento', 'aguardando', 'paralisado', 'atrasado'].indexOf(st) >= 0 && !acc[pid].ativa) acc[pid].ativa = kind;
      else if (st === 'pendente') {
        if (!acc[pid].pend) acc[pid].pend = kind;
        if (acc[pid].ok > 0 && !acc[pid].pendPosOk) acc[pid].pendPosOk = kind;
      }
    });
    var concl = {}, fase = {};
    Object.keys(acc).forEach(function (pid) {
      concl[pid] = acc[pid].total > 0 && acc[pid].ok >= acc[pid].total;
      if (!concl[pid]) fase[pid] = acc[pid].ativa || acc[pid].pendPosOk || acc[pid].pend || '';
    });
    return { concl: concl, fase: fase, aplicavel: aplicavel };
  }
  function _capRetornados(etapasRaw) {
    var ret = {};
    (etapasRaw || []).forEach(function (e) {
      var pid = String(e.processoId || '').trim();
      if (!pid) return;
      if (_capNormStatus(e.status) === 'retornado' || _capIsRetornoFilaMotivo(e.motivoAtraso)) ret[pid] = true;
    });
    return ret;
  }

  // Agrega a FASE INTERNA da unidade:
  //   totalPts = cargas internas ATIVAS (não concluídas, não retornadas)
  //              + "outros fixos" de cada servidor
  //   tetoPts  = nº de servidores × 10 (mesmo teto interno do AppSEL)
  function _construirCapacidadeInterna(cargasRaw, etapasRaw, servidoresRaw, processosRaw) {
    var TETO_INT = 10;
    var servidores = servidoresRaw || [];
    var procs = {}, equipe = {};
    (processosRaw || []).forEach(function(p) { procs[String(p.id || p._id || '').trim()] = p; });
    servidores.forEach(function(s) { equipe[_capNormText(s.nome)] = true; });
    etapasRaw = (etapasRaw || []).map(function(e) {
      var p = procs[String(e.processoId || '').trim()];
      return p ? etapasEfetivas(p, [e])[0] : e;
    });
    var fases = _capFasesProc(etapasRaw);
    var retornados = _capRetornados(etapasRaw);

    var processosPts = 0;
    (cargasRaw || []).forEach(function (c) {
      var serv = String(c.servidor || '').trim();
      var pid = String(c.processoId || '').trim();
      if (!serv || !pid) return;
      if (!equipe[_capNormText(serv)]) return;  // mesmo roster do resumo interno do App
      if (c.ativo !== true) return;             // só carga ATIVA conta no total
      if (fases.concl[pid]) return;             // processo concluído
      if (retornados[pid]) return;              // devolvido à fila
      var kind = _capNormText(c.fase).indexOf('ext') >= 0 ? 'ext' : 'int';
      if (kind !== 'int') return;               // KPI público = fase interna
      if (fases.aplicavel[pid] && !fases.aplicavel[pid].int) return;
      if (fases.fase[pid] === 'ext') return;    // processo já na fase externa
      processosPts += _capRound1(_capNum(c.p1) + _capNum(c.p2) + _capNum(c.p3));
    });

    var outrosPts = 0;
    servidores.forEach(function (s) { outrosPts += _capNum(s.outrosFixo); });

    return {
      totalPts: _capRound1(processosPts + outrosPts),
      tetoPts: servidores.length * TETO_INT,
      qtdServidores: servidores.length
    };
  }

  function aplicarDisponibilidade(ag, agenda, hoje) {
    if (!ag.qtdServidores) return { ok: false, erro: 'Sem equipe cadastrada nesta unidade' };
    var ausentes = 0;
    var resumoIndisponivel = !!(agenda && agenda.__erroLeitura);
    var transicoes = agenda && agenda.transicoes;
    if (typeof transicoes === 'string') {
      try { transicoes = JSON.parse(transicoes); }
      catch (e) { transicoes = []; resumoIndisponivel = true; }
    }
    if (agenda && agenda.versao !== 1) resumoIndisponivel = true;
    if (!Array.isArray(transicoes)) { transicoes = []; if (agenda) resumoIndisponivel = true; }
    transicoes.forEach(function(t) {
      if (t && t.data <= hoje) ausentes = Number(t.ausentes);
    });
    if (!Number.isInteger(ausentes) || ausentes < 0 || ausentes > ag.qtdServidores) {
      ausentes = 0; resumoIndisponivel = true;
    }
    var teto = Math.max(0, ag.qtdServidores - ausentes) * 10;
    var pct = teto > 0 ? Math.round(ag.totalPts / teto * 100 + 1e-9) : null;
    var ocupacao = teto > 0 ? ag.totalPts / teto : null;
    var nivel = ocupacao === null || ocupacao >= 0.9 ? '🔴 Máxima' : ocupacao >= 0.6 ? '🟡 Limitada' : '🟢 Disponível';
    var mensagem = pct === null ? 'Sem capacidade disponível — aguardar orientação do setor'
      : ocupacao >= 0.9 ? 'Capacidade máxima — não encaminhar novos processos; aguardar orientação do SEL'
      : ocupacao >= 0.6 ? 'Capacidade limitada — encaminhar somente demandas prioritárias ou de baixa complexidade'
      : 'Setor disponível — novos processos podem ser encaminhados regularmente';
    return { ok: true, pct: pct, nivel: nivel,
      mensagem: (resumoIndisponivel ? 'Disponibilidade da equipe pendente de sincronização. ' : (ausentes ? 'Capacidade reduzida. ' : '')) + mensagem,
      totalPts: ag.totalPts, tetoPts: teto, capacidadeReduzida: ausentes > 0,
      disponibilidadeIndisponivel: resumoIndisponivel, semCapacidade: teto === 0, fase: 'interna' };
  }

  function carregarCapacidade() {
    var cfg = (root.PAINEL_CONFIG && root.PAINEL_CONFIG.firebase) || null;
    if (!cfg || !root.firebase) return Promise.reject(new Error('Firebase nao configurado.'));
    if (!root.firebase.apps || !root.firebase.apps.length) root.firebase.initializeApp(cfg);
    var db = root.firebase.firestore();
    var base = db.collection('unidades').doc(_unidadeId());
    return Promise.all([
      base.collection('cargas').get(),
      base.collection('etapas').get(),
      base.collection('servidores').get(),
      base.collection('config').doc('capacidadeDisponivel').get().catch(function() { return { exists: true, data: function(){ return { __erroLeitura: true }; } }; }),
      base.collection('processos').get()
    ]).then(function (s) {
      var map = function (snap) { return snap.docs.map(function (d) { var o = d.data(); o._id = d.id; return o; }); };
      var ag = _construirCapacidadeInterna(map(s[0]), map(s[1]), map(s[2]), map(s[4]));
      // Ausência do documento mantém o comportamento legado; falhas de leitura
      // rejeitam o KPI, sem anunciar uma disponibilidade fictícia.
      var hoje = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
      return aplicarDisponibilidade(ag, s[3].exists ? s[3].data() : null, hoje);
    });
  }

  root.PainelFirestore = {
    aplicarDisponibilidade: aplicarDisponibilidade,
    construirCapacidadeInterna: _construirCapacidadeInterna,
    construirProcessos: construirProcessos,
    carregarVisaoGeral: carregarVisaoGeral,
    listarUnidades: listarUnidades,
    unidadeAtual: _unidadeId,
    carregar: carregar,
    carregarCapacidade: carregarCapacidade,
    carregarDadosUnidade: carregarDadosUnidade
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = root.PainelFirestore;
  }
})(typeof window !== 'undefined' ? window : globalThis);

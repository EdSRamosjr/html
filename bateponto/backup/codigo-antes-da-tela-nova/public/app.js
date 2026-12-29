const $ = s => document.querySelector(s);
let eu;
const el = (tag, props = {}, ...filhos) => { const e = Object.assign(document.createElement(tag), props); e.append(...filhos); return e; };
const aviso = m => { $('#aviso').textContent = m; };
const quando = d => new Date(d).toLocaleString('pt-BR');

async function api(url, corpo) {
  const form = corpo instanceof FormData;
  const res = await fetch('/api/' + url, corpo && { method: 'POST', body: form ? corpo : JSON.stringify(corpo), headers: form ? {} : { 'Content-Type': 'application/json' } });
  // Sessão vencida com o sistema aberto: volta para a tela de login
  if (res.status === 401 && eu && url !== 'login') { location.reload(); return new Promise(() => {}); }
  const dados = await res.json();
  if (!res.ok) throw new Error(dados.erro);
  return dados;
}

// Nome de cada tipo na tela. No banco ficam Pausa e Retorno
const NOMES = { Entrada: 'Entrada', Pausa: 'Saída para almoço', Retorno: 'Retorno do almoço', 'Saída': 'Saída' };
function mapa(p) {
  if (p.lat == null) return el('em', { textContent: 'Sem localização' });
  const precisao = p.precisao == null ? '' : ` (±${Math.round(p.precisao)} m)`;
  return el('a', { href: `https://www.google.com/maps?q=${p.lat},${p.lng}`, target: '_blank', rel: 'noopener', textContent: `GPS ${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}${precisao}${p.gpsOriginal ? ', da marcação original' : ''}` });
}
const semana = d => {
  if (!d) return 'Sem data';
  const i = new Date(d); i.setHours(0, 0, 0, 0); i.setDate(i.getDate() - (i.getDay() + 6) % 7);
  const f = new Date(i); f.setDate(f.getDate() + 6);
  const c = x => x.toLocaleDateString('pt-BR');
  return `Semana de ${c(i)} a ${c(f)}`;
};
const agrupar = lista => lista.reduce((g, r) => g.set(semana(r.dataHora), [...(g.get(semana(r.dataHora)) ?? []), r]), new Map());
const gestor = () => ['empresa', 'supervisor'].includes(eu.papel);
const selo = s => el('span', { className: 'selo ' + (['Pendente', 'Desativado', 'Incluída', 'Conferir', 'Em andamento', 'Folga', 'Falta'].includes(s) ? 'alerta' : 'ok'), textContent: s });
const botao = (texto, acao) => el('button', { type: 'button', textContent: texto, onclick: ev => acao(ev.currentTarget).catch(e => aviso(e.message)) });
// Valor de um campo datetime-local, no horário deste aparelho
const paraCampo = d => { const x = new Date(d); return new Date(x - x.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
const descreve = v => `${NOMES[v.tipo]} em ${quando(v.dataHora)}`;
const historico = a => el('small', { className: 'ajuste', textContent: `${a.acao} por ${a.autor} em ${quando(a.dataHora)}. ${a.antes ? 'Antes: ' + descreve(a.antes) + '. ' : ''}Motivo: ${a.motivo}` });
function correcao(p) {
  const tipo = el('select', {}, ...['Entrada', 'Pausa', 'Retorno', 'Saída'].map(t => new Option(NOMES[t], t, false, t === p.tipo)));
  const inicial = paraCampo(p.dataHora), hora = el('input', { type: 'datetime-local', value: inicial, required: true });
  const motivo = el('input', { required: true, maxLength: 500 });
  const enviar = async (corpo, msg) => {
    if (!form.reportValidity()) return;
    await api(`pontos/${p.id}/corrigir`, { ...corpo(), motivo: motivo.value });
    await carregar('ponto'); aviso(msg);
  };
  const form = el('form', { onsubmit: ev => ev.preventDefault() }, el('label', {}, 'Tipo', tipo), el('label', {}, 'Data e hora', hora), el('label', {}, 'Motivo da correção', motivo),
    el('div', { className: 'acoes' },
      // Sem mudança na hora, mantém os segundos do registro original
      botao('Salvar correção', () => enviar(() => ({ tipo: tipo.value, dataHora: hora.value === inicial ? p.dataHora : new Date(hora.value).toISOString() }), 'Ponto corrigido.')),
      botao('Desconsiderar marcação', () => enviar(() => ({ anular: true }), 'Marcação desconsiderada. A original continua guardada.'))));
  return el('details', { className: 'corrigir' }, el('summary', { textContent: 'Corrigir' }), form);
}
const cartoes = {
  material: ['materiais', m => [selo(m.status), el('b', { textContent: ` ${m.quantidade} × ${m.item}` }),
    el('div', { textContent: [m.autor, m.observacao].filter(Boolean).join(' - ') }),
    ...(gestor() && m.status === 'Pendente' ? [botao('Marcar como atendido', () => api(`materiais/${m.id}/atender`, {}).then(() => abrir(atual)))] : [])]],
  ocorrencia: ['ocorrencias', o => [selo(o.status), el('b', { textContent: ` ${o.cliente} - urgência ${o.urgencia}` }),
    el('div', { textContent: o.descricao }), el('small', { textContent: `${o.autor}, ${quando(o.dataHora)}` }),
    ...o.anexos.map(a => el(a.mime.startsWith('video') ? 'video' : 'img', { src: '/anexos/' + a.id, controls: true, alt: 'Anexo da ocorrência' })),
    ...(gestor() && o.status === 'Pendente' ? [botao('Marcar como resolvida', () => api(`ocorrencias/${o.id}/resolver`, {}).then(() => abrir(atual)))] : [])]],
};
const cartao = (tipo, r) => el('article', {}, ...cartoes[tipo][1](r));

// Avisos de saúde
const dias = a => (a.inicio === a.fim ? dataCurta(a.inicio) : `${dataCurta(a.inicio)} a ${dataCurta(a.fim)}`);
function juntarAtestado(a) {
  const form = el('form', { onsubmit: ev => ev.preventDefault() }, el('label', {}, 'Foto ou PDF', el('input', { type: 'file', name: 'atestado', accept: 'image/*,application/pdf', multiple: true, required: true })),
    el('label', {}, 'Afastado até', el('input', { type: 'date', name: 'fim', value: a.fim, min: a.inicio })),
    botao('Enviar atestado', async b => {
      if (!form.reportValidity()) return;
      b.disabled = true; aviso('Enviando...');
      try { await api(`avisos/${a.id}/atestado`, new FormData(form)); await carregar('saude'); aviso('Atestado enviado.'); } finally { b.disabled = false; }
    }));
  return el('details', { className: 'corrigir' }, el('summary', { textContent: 'Adicionar atestado' }), form);
}
async function saude() {
  $('#saude-dica').textContent = eu.papel === 'empresa' ? 'Avisos enviados pela equipe. O atestado é um dado de saúde: não repasse.' : 'O supervisor vê o aviso. O arquivo do atestado só você e a empresa abrem.';
  $('#f-saude').hidden = eu.papel === 'empresa';
  $('#f-saude [name=inicio]').value ||= hoje();
  return (await api('avisos')).map(a => el('article', {}, selo(a.status), el('b', { textContent: ` ${a.autor}: ${dias(a)}` }),
    ...(a.mensagem ? [el('div', { textContent: a.mensagem })] : []),
    el('small', { textContent: `Enviado em ${quando(a.dataHora)}.${a.visto ? ` Visto por ${a.visto}.` : ''} ${a.quantos ? 'Com atestado.' : 'Sem atestado.'}` }),
    ...a.atestados.map((t, i) => el('div', {}, el('a', { href: '/atestados/' + t.id, target: '_blank', rel: 'noopener', textContent: `Abrir atestado ${i + 1}${t.mime === 'application/pdf' ? ' (PDF)' : ''}` }))),
    ...(a.meu ? [juntarAtestado(a)] : []),
    ...(a.podeVer && a.status === 'Pendente' ? [botao('Marcar como visto', () => api(`avisos/${a.id}/visto`, {}).then(() => abrir('saude')))] : [])));
}

// Avisos ao gestor: aparecem no Resumo e no número ao lado das abas
let alertas = { lista: [], saude: 0 };
async function verAlertas() {
  if (!eu || !gestor() || !$('#aba-resumo')) return;
  alertas = await api('alertas');
  for (const [id, n] of [['resumo', alertas.lista.length], ['saude', alertas.saude]]) $('#aba-' + id).textContent = $('#' + id).dataset.titulo + (n ? ` (${n})` : '');
}
setInterval(() => { if (!document.hidden) verAlertas().catch(() => {}); }, 60000);
const textoAlerta = a => (a.tipo === 'folga' ? `bateu ponto em dia de folga, ${dataCurta(a.dia)}, às ${new Date(a.hora).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`
  : `sem ponto em dia de trabalho, ${dataCurta(a.dia)}${a.saude ? ', com aviso de saúde' : ''}.`);
const atencao = () => [el('h3', { textContent: 'Precisa de atenção (últimos 7 dias)' }),
  ...(alertas.saude ? [el('article', {}, el('b', { textContent: `${alertas.saude} aviso(s) de saúde sem ver. ` }), botao('Ver avisos de saúde', async () => abrir('saude')))] : []),
  ...alertas.lista.map(a => el('article', {}, selo(a.tipo === 'folga' ? 'Folga' : 'Falta'), el('b', { textContent: ` ${a.nome} ` }), textoAlerta(a))),
  ...(alertas.saude || alertas.lista.length ? [] : [el('p', { textContent: 'Nenhum ponto em dia de folga nem falta. Só entra aqui quem tem escala na aba Folgas.' })])];

async function resumo() {
  const [p, m, o] = await Promise.all([...['pontos', 'materiais', 'ocorrencias'].map(u => api(u)), verAlertas()]);
  const tudo = [...p.filter(r => !r.anulado).map(r => ['ponto', r]), ...m.map(r => ['material', r]), ...o.map(r => ['ocorrencia', r])].map(([tipo, r]) => ({ tipo, r, dataHora: r.dataHora }));
  tudo.sort((a, b) => (b.dataHora ?? '').localeCompare(a.dataHora ?? ''));
  return [...atencao(), ...[...agrupar(tudo)].map(([titulo, itens], n) => {
    const de = t => itens.filter(i => i.tipo === t), abertos = itens.filter(i => i.r.status === 'Pendente');
    const numero = (v, nome) => el('div', {}, el('strong', { textContent: v }), nome);
    return el('details', { open: n === 0 }, el('summary', { textContent: titulo }),
      el('div', { className: 'numeros' }, numero(de('ocorrencia').length, 'ocorrências'), numero(de('material').length, 'pedidos de material'), numero(de('ponto').length, 'registros de ponto'), numero(abertos.length, 'pendentes')),
      ...(abertos.length ? abertos.map(i => cartao(i.tipo, i.r)) : [el('p', { textContent: 'Nada pendente nesta semana.' })]));
  })];
}

const duracao = ms => { const m = Math.floor(ms / 6e4); return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`; };
const limites = id => { const [ano, mes] = $(`#${id} .mes`).value.split('-').map(Number); return [new Date(ano, mes, 1), new Date(ano, mes + 1, 1)]; };
const consulta = id => { const [de, ate] = limites(id); return '?' + new URLSearchParams({ de: de.toISOString(), ate: ate.toISOString() }); };

// Uma marcação do dia: nome, hora e GPS
function marcacao(p, dia, corrigivel) {
  const d = new Date(p.dataHora), hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return el('div', { className: 'marca' }, el('small', { textContent: NOMES[p.tipo] }), el('strong', { textContent: hora }),
    ...(d.toDateString() === dia.toDateString() ? [] : [el('small', { textContent: d.toLocaleDateString('pt-BR') })]),
    ...(p.manual ? [selo('Incluída')] : []), mapa(p),
    ...p.ajustes.map(historico), ...(corrigivel ? [correcao(p)] : []));
}
async function espelho(id, bloco) {
  const e = await api(`espelho/${id}${consulta('ponto')}`), [de, ate] = limites('ponto'), linha = (t, v) => el('div', {}, el('b', { textContent: t + ': ' }), v);
  const fim = new Date(ate - 1);
  return [
    el('div', { className: 'dados' }, linha('Empresa', e.empresa.nome), linha('Funcionário', e.pessoa.nome), linha('Período', `${de.toLocaleDateString('pt-BR')} a ${fim.toLocaleDateString('pt-BR')}`), linha('Emitido em', quando(Date.now())),
      linha('Total das jornadas completas', duracao(e.total))),
    botao('Imprimir ou salvar em PDF', async () => imprimir(bloco)),
    ...(e.jornadas.length ? e.jornadas.map(j => {
      const dia = new Date(j.inicio);
      return el('article', {}, el('b', { textContent: dia.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' }) + ' ' }), selo(j.situacao),
        el('div', { className: 'marcas' }, ...j.marcas.map(p => marcacao(p, dia, e.corrigivel))),
        el('small', { textContent: j.situacao === 'Conferir' ? 'Marcações incompletas ou fora de ordem: não entram no total.' : `Trabalhado: ${duracao(j.trabalhado)} | Pausa: ${duracao(j.pausa)}` }));
    }) : [el('p', { textContent: 'Nenhuma marcação neste mês.' })]),
    ...(e.desconsideradas.length ? [el('h3', { textContent: 'Marcações desconsideradas' }), ...e.desconsideradas.map(p => el('article', {}, el('s', { textContent: descreve(p) }), el('div', {}, mapa(p)), ...p.ajustes.map(historico)))] : []),
  ];
}
function imprimir(bloco) {
  bloco.classList.add('alvo'); document.body.classList.add('imprimindo');
  window.addEventListener('afterprint', () => { bloco.classList.remove('alvo'); document.body.classList.remove('imprimindo'); }, { once: true });
  window.print();
}
const abertas = new Set();
async function pontos() {
  const pessoas = await api('pessoas');
  return pessoas.map(p => {
    const corpo = el('div'), bloco = el('details', { className: 'pessoa' }, el('summary', { textContent: p.nome }), corpo);
    bloco.ontoggle = async () => {
      if (!bloco.open) return abertas.delete(p.id);
      abertas.add(p.id);
      if (corpo.hasChildNodes()) return;
      corpo.textContent = 'Carregando...';
      try { corpo.replaceChildren(...await espelho(p.id, bloco)); } catch (e) { corpo.replaceChildren(); aviso(e.message); }
    };
    bloco.open = pessoas.length === 1 || abertas.has(p.id);
    return bloco;
  });
}

async function horas() {
  const pessoas = await api('horas' + consulta('horas'));
  return pessoas.map(p => {
    const conferir = p.jornadas.filter(j => j.situacao === 'Conferir').length;
    const hora = d => new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    return el('details', { open: pessoas.length === 1 }, el('summary', { textContent: `${p.nome}: ${duracao(p.total)}${conferir ? ` (${conferir} a conferir)` : ''}` }),
      ...p.jornadas.map(j => el('article', {}, selo(j.situacao), el('b', { textContent: j.situacao === 'Conferir' ? ' Registros incompletos' : ` ${duracao(j.trabalhado)} trabalhadas` }),
        el('div', { textContent: `${hora(j.inicio)} até ${j.fim ? hora(j.fim) : 'sem saída'}` }), el('small', { textContent: `Pausa: ${duracao(j.pausa)}` }))));
  });
}

async function usuarios() {
  return (await api('usuarios')).map(u => el('article', {}, selo(u.ativo ? 'Ativo' : 'Desativado'), el('b', { textContent: ` ${u.nome}` }),
    el('div', { textContent: `Login: ${u.login} | Perfil: ${u.papel}` }),
    el('small', { textContent: 'Clientes: ' + (u.papel === 'empresa' || u.todos ? 'todos' : u.clientes.map(c => c.nome).join(', ') || 'nenhum') }),
    ...(u.papel !== 'empresa' || eu.geral ? [el('div', { className: 'acoes' },
      botao(u.ativo ? 'Desativar' : 'Reativar', () => api('usuarios/' + u.id, { ativo: !u.ativo }).then(() => abrir(atual))),
      el('input', { type: 'password', placeholder: 'Nova senha', autocomplete: 'new-password' }),
      botao('Trocar senha', async b => { const campo = b.previousElementSibling; await api('usuarios/' + u.id, { senha: campo.value }); campo.value = ''; aviso('Senha alterada.'); }))] : [])));
}

async function carregar(id) {
  let itens;
  if (id === 'ponto' && gestor()) $('#f-manual select').replaceChildren(...(await api('equipe')).map(p => new Option(p.nome, p.id)));
  if (id === 'resumo') itens = await resumo();
  else if (id === 'ponto') itens = await pontos();
  else if (id === 'horas') itens = await horas();
  else if (id === 'folgas') itens = await folgas();
  else if (id === 'saude') { itens = await saude(); await verAlertas(); }
  else if (id === 'cadastro') itens = eu.empresa ? await usuarios() : [];
  else itens = [...agrupar(await api(cartoes[id][0]))].flatMap(([titulo, lista]) => [el('h3', { textContent: titulo }), ...lista.map(r => cartao(id, r))]);
  $(`#${id} .lista`).replaceChildren(...(itens.length ? itens : [el('p', { textContent: 'Nada registrado ainda.' })]));
}

let atual;
function abrir(id) {
  atual = id;
  document.querySelectorAll('section').forEach(s => { s.hidden = s.id !== id; });
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('active', b.dataset.id === id));
  aviso('');
  carregar(id).catch(e => aviso(e.message));
}

async function iniciar() {
  eu = await api('eu');
  if (eu.geral && !eu.empresa && eu.empresas.length) return trocar(eu.empresas[0].id);
  $('#login').hidden = true; $('#app').hidden = $('#sair').hidden = $('#minha-senha').hidden = false;
  $('#quem').textContent = eu.geral ? 'Administrador geral' : `${eu.nome} (${eu.papel})`;
  $('#troca').hidden = !eu.geral;
  $('#troca select').replaceChildren(...eu.empresas.map(e => new Option(e.nome, e.id, false, e.id === eu.empresa)));
  $('#f-empresa').hidden = !eu.geral;
  $('#ponto form').hidden = $('#material form').hidden = eu.geral;
  diferenca = eu.agora - Date.now(); sugerir(eu.proximo);
  $('#f-dados').hidden = $('#f-cliente').hidden = $('#f-usuario').hidden = $('#lista-usuarios').hidden = !eu.empresa;
  $('#f-dados [name=nome]').value = eu.dadosEmpresa?.nome ?? '';
  $('#manual').hidden = !gestor();
  $('#ocorrencia form').hidden = eu.papel === 'cliente';
  document.querySelectorAll('.clientes').forEach(s => s.replaceChildren(...eu.clientes.map(c => new Option(c.nome, c.id))));
  const abas = eu.geral && !eu.empresa ? ['cadastro'] : eu.papel === 'cliente' ? ['ocorrencia'] : [...(gestor() ? ['resumo'] : []), 'ponto', 'horas', 'folgas', 'saude', 'material', 'ocorrencia', ...(eu.papel === 'empresa' ? ['cadastro'] : [])];
  $('nav').replaceChildren(...abas.map(id => { const b = el('button', { textContent: $('#' + id).dataset.titulo, onclick: () => abrir(id), id: 'aba-' + id }); b.dataset.id = id; return b; }));
  abrir(abas.includes(atual) ? atual : abas[0]);
  verAlertas().catch(() => {});
}
function trocar(id) { document.cookie = `emp=${Number(id)}; path=/; SameSite=Strict`; return iniciar(); }
document.querySelectorAll('.mes').forEach(s => s.replaceChildren(...Array.from({ length: 12 }, (_, i) => {
  const d = new Date(new Date().getFullYear(), new Date().getMonth() - i, 1);
  return new Option(d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }), `${d.getFullYear()}-${d.getMonth()}`);
})));
for (const id of ['ponto', 'horas']) $(`#${id} .mes`).onchange = () => carregar(id).catch(e => aviso(e.message));
// Relógio com a hora do servidor, que é a hora gravada na marcação
let diferenca = 0;
setInterval(() => { $('#relogio').textContent = new Date(Date.now() + diferenca).toLocaleTimeString('pt-BR'); }, 500);
const sugerir = tipo => { $('#ponto form [name=tipo]').value = tipo; };
$('#troca select').onchange = e => trocar(e.target.value);

const posicao = () => new Promise(ok => {
  if (!window.isSecureContext) return ok({ motivo: 'abra o sistema pelo endereço que começa com https' });
  if (!navigator.geolocation) return ok({ motivo: 'este navegador não informa a localização' });
  navigator.geolocation.getCurrentPosition(
    p => ok({ lat: p.coords.latitude, lng: p.coords.longitude, precisao: p.coords.accuracy }),
    e => ok({ motivo: e.code === 1 ? 'permita a localização para este site no navegador' : 'ligue o GPS do aparelho e tente em um lugar aberto' }), { enableHighAccuracy: true, timeout: 10000 });
});

// Calendário de folgas
const SEMANA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const hoje = () => paraCampo(new Date()).slice(0, 10), dataCurta = d => d.split('-').reverse().join('/');
let mesFolga = hoje().slice(0, 7);
$('#dias-folga').append(...SEMANA.map((n, i) => el('label', { className: 'linha' }, el('input', { type: 'checkbox', name: 'folgas', value: i }), ' ' + n)));
const ajustarForm = () => {
  const cinco = $('#f-escala [name=tipo]').value === '5x2';
  $('#dias-folga').hidden = !cinco; $('#rotulo-inicio').textContent = cinco ? 'Vale a partir de' : 'Primeiro dia de trabalho';
};
$('#f-escala [name=tipo]').onchange = ajustarForm;
async function folgas() {
  const campo = $('#folga-pessoa'), antes = campo.value, pessoas = await api('pessoas');
  campo.replaceChildren(...pessoas.map(p => new Option(p.nome, p.id, false, String(p.id) === antes)));
  campo.parentElement.hidden = pessoas.length === 1;
  const id = campo.value, r = await api(`escala/${id}?mes=${mesFolga}`), e = r.escala, [ano, mes] = mesFolga.split('-').map(Number);
  $('#mes-nome').textContent = new Date(ano, mes - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  $('#escala-atual').textContent = !e ? 'Nenhuma escala definida.' : `Escala ${e.tipo} a partir de ${dataCurta(e.inicio)}${e.tipo === '5x2' ? ', folga ' + e.folgas.map(d => SEMANA[d]).join(' e ') : ''}.`;
  $('#definir-escala').hidden = !r.editavel;
  $('#folga-dica').textContent = 'Os dias com * foram trocados à mão.' + (r.editavel && e ? ' Toque em um dia para trocar entre trabalho e folga.' : '');
  $('#f-escala [name=tipo]').value = e?.tipo ?? '5x2'; $('#f-escala [name=inicio]').value = e?.inicio ?? hoje();
  document.querySelectorAll('#dias-folga input').forEach(c => { c.checked = (e?.tipo === '5x2' ? e.folgas : [0, 6]).includes(Number(c.value)); });
  ajustarForm();
  return [el('div', { className: 'calendario' }, ...SEMANA.map(n => el('b', { textContent: n })), ...Array.from({ length: new Date(ano, mes - 1, 1).getDay() }, () => el('span')),
    ...r.dias.map(d => {
      const props = { className: `dia ${(d.estado ?? '').toLowerCase()}${d.dia === hoje() ? ' hoje' : ''}`, title: `${dataCurta(d.dia)}: ${d.estado ?? 'sem escala'}${d.alterado ? ' (trocado à mão)' : ''}` };
      const partes = [el('strong', { textContent: Number(d.dia.slice(8)) }), el('small', { textContent: ({ Folga: 'Folga', Trabalho: 'Trab.' }[d.estado] ?? '') + (d.alterado ? '*' : '') })];
      if (!r.editavel || !d.estado) return el('div', props, ...partes);
      const novo = d.estado === 'Folga' ? 'Trabalho' : 'Folga';
      return el('button', { ...props, type: 'button', onclick: async ev => {
        ev.currentTarget.disabled = true;
        try { await api(`escala/${id}/dia`, { dia: d.dia, estado: novo }); await carregar('folgas'); aviso(`${dataCurta(d.dia)}: ${novo.toLowerCase()}.`); } catch (e) { aviso(e.message); await carregar('folgas'); }
      } }, ...partes);
    }))];
}
const verFolgas = () => carregar('folgas').catch(e => aviso(e.message));
const mudarMes = n => { const [a, m] = mesFolga.split('-').map(Number); mesFolga = paraCampo(new Date(a, m - 1 + n, 1, 12)).slice(0, 7); return verFolgas(); };
$('#mes-antes').onclick = () => mudarMes(-1); $('#mes-depois').onclick = () => mudarMes(1);
$('#folga-pessoa').onchange = verFolgas;

function aoEnviar(seletor, acao, ok) {
  $(seletor).onsubmit = async ev => {
    ev.preventDefault();
    const form = ev.target, botao = form.querySelector('button');
    botao.disabled = true; aviso('Enviando...');
    try { await acao(new FormData(form), form); form.reset(); if (ok) await ok(); }
    catch (e) { aviso(e.message); }
    botao.disabled = false;
  };
}
aoEnviar('#login', async f => { await api('login', Object.fromEntries(f)); aviso(''); await iniciar(); });
let feito;
aoEnviar('#ponto form', async f => {
  const { motivo, ...gps } = await posicao();
  feito = { ...await api('pontos', { tipo: f.get('tipo'), ...gps }), gps: gps.lat != null, motivo };
}, async () => {
  sugerir(feito.proximo);
  await carregar('ponto');
  aviso(`Ponto registrado em ${quando(feito.dataHora)}, ${feito.gps ? 'com localização.' : `SEM localização: ${feito.motivo}.`}`);
});
aoEnviar('#f-manual', async f => {
  await api('pontos/manual', { ...Object.fromEntries(f), dataHora: new Date(f.get('dataHora')).toISOString() });
  await carregar('ponto'); aviso('Registro incluído.');
});
aoEnviar('#f-escala', async f => { await api('escala/' + $('#folga-pessoa').value, { tipo: f.get('tipo'), inicio: f.get('inicio'), folgas: f.getAll('folgas') }); }, async () => { await carregar('folgas'); aviso('Escala salva.'); });
aoEnviar('#f-saude', async f => { if (!f.get('atestado')?.size) f.delete('atestado'); await api('avisos', f); }, async () => { await carregar('saude'); aviso('Aviso enviado. Melhoras!'); });
aoEnviar('#material form', async f => { await api('materiais', Object.fromEntries(f)); await carregar('material'); aviso('Solicitação enviada.'); });
aoEnviar('#ocorrencia form', async f => { await api('ocorrencias', f); await carregar('ocorrencia'); aviso('Ocorrência registrada.'); });
aoEnviar('#f-dados', async f => { await api('empresa', Object.fromEntries(f)); }, async () => { await iniciar(); aviso('Dados da empresa salvos.'); });
aoEnviar('#f-cliente', async f => { await api('clientes', Object.fromEntries(f)); await iniciar(); aviso('Cliente cadastrado.'); });
aoEnviar('#f-usuario', async f => { await api('usuarios', { ...Object.fromEntries(f), clientes: f.getAll('clientes') }); await carregar('cadastro'); aviso('Usuário criado.'); });
$('#minha-senha').onclick = () => { $('#f-senha').hidden = !$('#f-senha').hidden; };
aoEnviar('#f-senha', async f => { await api('senha', Object.fromEntries(f)); }, () => { $('#f-senha').hidden = true; aviso('Senha alterada.'); });
$('#sair').onclick = async () => { await api('sair', {}); location.reload(); };
iniciar().catch(() => {});
aoEnviar('#f-empresa', async f => { const { id } = await api('empresas', Object.fromEntries(f)); await trocar(id); aviso('Empresa cadastrada e selecionada.'); });

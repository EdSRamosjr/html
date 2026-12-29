const $ = s => document.querySelector(s);
let eu;
const el = (tag, props = {}, ...filhos) => { const e = Object.assign(document.createElement(tag), props); e.append(...filhos); return e; };
// Mensagem fixa no rodapé, visível em qualquer altura da página
let fecharAviso;
const aviso = m => { $('#aviso').textContent = m; clearTimeout(fecharAviso); if (m && m !== 'Enviando...') fecharAviso = setTimeout(() => { $('#aviso').textContent = ''; }, 9000); };
$('#aviso').onclick = () => aviso('');
// Janela com botões grandes. Devolve o valor do botão tocado
const janela = (titulo, conteudo, botoes) => new Promise(ok => {
  const j = $('#janela'); let valor = null;
  $('#janela-titulo').textContent = titulo; $('#janela-texto').replaceChildren(...[conteudo].flat());
  $('#janela-botoes').replaceChildren(...botoes.map(([texto, v, classe]) => el('button', { type: 'button', textContent: texto, className: 'grande ' + (classe ?? ''), onclick: () => { valor = v; j.close(); } })));
  j.onclose = () => ok(valor);
  if (!j.open) j.showModal();
});
const paragrafo = textContent => el('p', { textContent });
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
  $('#saude-dica').textContent = eu.papel === 'empresa' && !eu.delegado ? 'Avisos enviados pela equipe. O atestado é um dado de saúde: não repasse.' : 'O supervisor vê o aviso. O arquivo do atestado só abre para você, para a empresa e para quem ela autorizar.';
  $('#f-saude').hidden = eu.papel === 'empresa' && !eu.delegado;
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
  for (const [id, n] of [['resumo', alertas.lista.length], ['saude', alertas.saude]]) { const c = $('#aba-' + id + ' .conta'); if (c) { c.textContent = n || ''; c.hidden = !n; } }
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
    el('div', { textContent: `Login: ${u.login} | Perfil: ${u.total ? 'supervisor com acesso total' : u.papel}` }),
    el('small', { textContent: 'Clientes: ' + (u.papel === 'empresa' || u.todos || u.total ? 'todos' : u.clientes.map(c => c.nome).join(', ') || 'nenhum') }),
    ...(u.editavel ? [el('div', { className: 'acoes' },
      botao(u.ativo ? 'Desativar' : 'Reativar', () => api('usuarios/' + u.id, { ativo: !u.ativo }).then(() => abrir(atual))),
      el('input', { type: 'password', placeholder: 'Nova senha', autocomplete: 'new-password' }),
      botao('Trocar senha', async b => { const campo = b.previousElementSibling; await api('usuarios/' + u.id, { senha: campo.value }); campo.value = ''; aviso('Senha alterada.'); }))] : [])));
}

// O que cada supervisor pode fazer. A empresa e o login geral mudam
let abrirPermissao;
const opcao = (tipo, name, value, titulo, texto, checked) => el('label', {}, el('input', { type: tipo, name, value, checked: !!checked }), el('span', {}, el('b', { textContent: titulo }), texto ?? ''));
const grupo = (titulo, ...itens) => el('fieldset', { className: 'escolhas' }, el('legend', { textContent: titulo }), ...itens);
async function permissoes() {
  const { supervisores, funcionarios } = await api('permissoes'), nomeLocal = id => eu.clientes.find(c => c.id === id)?.nome ?? '';
  const aberta = abrirPermissao; abrirPermissao = null;
  return supervisores.map(u => {
    const resumo = u.total ? `Acesso total, igual à empresa. ${u.atestados ? 'Abre atestados.' : 'Não abre atestados.'}`
      : `Locais: ${u.todos ? 'todos' : u.clientes.map(nomeLocal).join(', ') || 'nenhum'}. Folgas: ${{ locais: 'de todos os funcionários desses locais', nenhum: 'não pode mudar', escolhidos: 'só de ' + (funcionarios.filter(p => u.pessoas.includes(p.id)).map(p => p.nome).join(', ') || 'ninguém') }[u.folgas]}.`;
    const topo = el('summary', {}, el('b', { textContent: u.nome + (u.ativo ? '' : ' (desativado)') }), el('small', { className: 'resumo-permissao', textContent: resumo }));
    if (!u.editavel) return el('details', {}, topo, el('p', { textContent: 'Só o login principal da empresa muda este acesso.' }));
    const modo = grupo('O que ' + u.nome + ' pode fazer?', opcao('radio', 'modo', 'locais', 'Cuidar só de alguns locais', 'Você escolhe os locais e as folgas', !u.total),
      ...(eu.delegado ? [] : [opcao('radio', 'modo', 'total', 'Tudo, igual à empresa', 'Vê e muda tudo, cadastra pessoas e troca senhas', u.total)]));
    const atestados = grupo('Atestado médico', opcao('checkbox', 'atestados', '1', 'Pode abrir os atestados', 'É um dado de saúde: marque só se precisar', u.atestados));
    const locais = grupo('De quais locais cuida?', opcao('checkbox', 'todos', '1', 'Todos os locais', 'Inclui os que forem cadastrados depois', u.todos), ...eu.clientes.map(c => opcao('checkbox', 'clientes', c.id, c.nome, '', u.clientes.includes(c.id))));
    const folga = grupo('Pode mudar as folgas de quem?', opcao('radio', 'folgas', 'locais', 'De todos os funcionários desses locais', '', u.folgas === 'locais'), opcao('radio', 'folgas', 'escolhidos', 'Só de alguns funcionários', '', u.folgas === 'escolhidos'), opcao('radio', 'folgas', 'nenhum', 'De ninguém', 'Só vê as folgas', u.folgas === 'nenhum'));
    const vazio = paragrafo('Não há funcionários nos locais marcados.');
    const pessoas = grupo('Quais funcionários?', ...funcionarios.map(p => opcao('checkbox', 'pessoas', p.id, p.nome, nomeLocal(p.cliente_id), u.pessoas.includes(p.id))), vazio);
    const form = el('form', {}, modo, atestados, locais, folga, pessoas, el('button', { className: 'grande', textContent: 'Salvar permissões' }));
    // Mostra só as perguntas que valem para o que foi marcado
    const ajustar = () => {
      const f = new FormData(form), total = f.get('modo') === 'total', todos = !!f.get('todos'), marcados = f.getAll('clientes');
      atestados.hidden = !total; locais.hidden = folga.hidden = total; pessoas.hidden = total || f.get('folgas') !== 'escolhidos';
      locais.querySelectorAll('[name=clientes]').forEach(i => { i.parentElement.hidden = todos; });
      let n = 0;
      pessoas.querySelectorAll('input').forEach(i => { const ok = todos || marcados.includes(String(funcionarios.find(p => p.id === Number(i.value)).cliente_id)); i.parentElement.hidden = !ok; n += ok; });
      vazio.hidden = n > 0;
    };
    form.onchange = ajustar; ajustar();
    form.onsubmit = async ev => {
      ev.preventDefault();
      const f = new FormData(form), total = f.get('modo') === 'total', b = form.querySelector('button');
      if (total && !u.total && !await janela(`Dar acesso total para ${u.nome}?`, paragrafo('Essa pessoa vai poder ver e mudar tudo da empresa, cadastrar pessoas e trocar senhas.'), [['Sim, dar acesso total', true, 'verde'], ['Não', false, 'claro']])) return;
      b.disabled = true;
      try { await api('permissoes/' + u.id, { total, todos: !!f.get('todos'), atestados: !!f.get('atestados'), folgas: f.get('folgas'), clientes: f.getAll('clientes'), pessoas: f.getAll('pessoas') }); await carregar('permissoes'); aviso('Permissões salvas. Já estão valendo.'); }
      catch (e) { aviso(e.message); b.disabled = false; }
    };
    return el('details', { open: u.id === aberta }, topo, form);
  });
}

async function carregar(id) {
  let itens;
  if (id === 'ponto' && gestor()) $('#f-manual select').replaceChildren(...(await api('equipe')).map(p => new Option(p.nome, p.id)));
  if (id === 'resumo') itens = await resumo();
  else if (id === 'ponto') itens = await pontos();
  else if (id === 'horas') itens = await horas();
  else if (id === 'folgas') itens = await folgas();
  else if (id === 'saude') { itens = await saude(); await verAlertas(); }
  else if (id === 'permissoes') itens = await permissoes();
  else if (id === 'cadastro') itens = eu.empresa ? await usuarios() : [];
  else if (id === 'inicio' || id === 'senha') return id === 'inicio' && verAlertas();
  else itens = [...agrupar(await api(cartoes[id][0]))].flatMap(([titulo, lista]) => [el('h3', { textContent: titulo }), ...lista.map(r => cartao(id, r))]);
  $(`#${id} .lista`).replaceChildren(...(itens.length ? itens : [el('p', { textContent: 'Nada registrado ainda.' })]));
}

// Nome e desenho de cada botão do menu: [ícone, para o funcionário, para o gestor]
const MENU = {
  resumo: ['📋', 'Resumo', 'Resumo da semana'], ponto: ['🕒', 'Meus pontos', 'Pontos da equipe'], horas: ['⏱️', 'Minhas horas', 'Horas da equipe'], folgas: ['📅', 'Minhas folgas', 'Folgas da equipe'],
  saude: ['🤒', 'Não estou bem', 'Avisos de saúde'], material: ['📦', 'Pedir material', 'Pedidos de material'], ocorrencia: ['⚠️', 'Avisar um problema', 'Problemas'], cadastro: ['👥', 'Cadastros', 'Cadastros'], permissoes: ['🔓', 'Supervisores', 'Supervisores'], senha: ['🔑', 'Minha senha', 'Minha senha'],
};
const nomeMenu = id => MENU[id][gestor() || eu.papel === 'cliente' ? 2 : 1];
let atual, abas = [];
const mostrar = id => {
  const mudou = atual !== id;
  atual = id;
  document.querySelectorAll('section').forEach(s => { s.hidden = s.id !== id; });
  $('#voltar').hidden = id === 'inicio';
  if (mudou) { scrollTo(0, 0); if ($('#janela').open) $('#janela').close(); }
  aviso('');
  return carregar(id).catch(e => aviso(e.message));
};
// O botão voltar do celular também volta ao início, em vez de fechar o sistema
function abrir(id) {
  if (id !== 'inicio' && !history.state?.tela) history.pushState({ tela: id }, '');
  else if (id !== 'inicio') history.replaceState({ tela: id }, '');
  return mostrar(id);
}
addEventListener('popstate', () => { if (eu) mostrar('inicio'); });
$('#voltar').onclick = () => (history.state?.tela ? history.back() : mostrar('inicio'));

async function iniciar() {
  eu = await api('eu');
  if (eu.geral && !eu.empresa && eu.empresas.length) return trocar(eu.empresas[0].id);
  $('#login').hidden = true; $('#app').hidden = $('#sair').hidden = false;
  $('#quem').textContent = eu.geral ? 'Administrador geral' : `Olá, ${eu.nome}`;
  $('#troca').hidden = !eu.geral || !eu.empresas.length;
  $('#troca select').replaceChildren(...eu.empresas.map(e => new Option(e.nome, e.id, false, e.id === eu.empresa)));
  diferenca = eu.agora - Date.now();
  // O botão de ponto fica no início para quem trabalha na equipe, e dentro de Pontos para o login da empresa
  $('#bater').hidden = eu.geral || eu.papel === 'cliente';
  if (eu.papel === 'empresa' && !eu.delegado) $('#ponto h2').after($('#bater')); else $('#inicio').prepend($('#bater'));
  verPonto(eu.proximo, eu.ultimo);
  $('#material form').hidden = eu.geral; $('#ocorrencia form').hidden = eu.papel === 'cliente'; $('#manual').hidden = !gestor();
  $('#d-empresa').hidden = !eu.geral;
  $('#d-dados').hidden = $('#d-cliente').hidden = $('#d-usuario').hidden = $('#lista-usuarios').hidden = !eu.empresa;
  $('#f-dados [name=nome]').value = eu.dadosEmpresa?.nome ?? '';
  document.querySelectorAll('.clientes').forEach(s => { s.replaceChildren(...eu.clientes.map(c => new Option(c.nome, c.id))); s.parentElement.hidden = eu.clientes.length === 1; });
  locais();
  abas = eu.geral && !eu.empresa ? ['cadastro'] : eu.papel === 'cliente' ? ['ocorrencia'] : [...(gestor() ? ['resumo'] : []), 'ponto', 'horas', 'folgas', 'saude', 'material', 'ocorrencia', ...(eu.papel === 'empresa' ? ['cadastro', 'permissoes'] : [])];
  abas.push('senha');
  for (const id of ['permissoes', 'ponto', 'horas', 'folgas', 'saude', 'material', 'ocorrencia']) $(`#${id} h2`).textContent = nomeMenu(id);
  if (eu.papel === 'empresa') $('#bater h2').textContent = 'Bater ponto';
  $('#menu').replaceChildren(...abas.map(id => el('button', { type: 'button', id: 'aba-' + id, className: 'cor-' + id, onclick: () => abrir(id) },
    el('span', { className: 'icone', textContent: MENU[id][0], ariaHidden: 'true' }), el('span', { textContent: nomeMenu(id) }), el('span', { className: 'conta', hidden: true }))));
  proximoPasso(); verAvisos();
  const pedida = location.hash.slice(1);
  if (pedida) history.replaceState(history.state, '', location.pathname);
  await (abas.includes(pedida) ? abrir(pedida) : mostrar(abas.includes(atual) ? atual : 'inicio'));
}
// Guia de configuração para a empresa: um passo de cada vez
function proximoPasso() {
  const abrirCadastro = id => async () => { await abrir('cadastro'); $(id).open = true; $(id).scrollIntoView({ block: 'center' }); };
  const passo = eu.geral && !eu.empresas.length ? ['Cadastre a primeira empresa.', 'Cadastrar empresa', abrirCadastro('#d-empresa')]
    : eu.papel !== 'empresa' || !eu.empresa ? null
    : !eu.clientes.length ? ['Cadastre o primeiro local de trabalho, como um condomínio ou uma loja.', 'Cadastrar local', abrirCadastro('#d-cliente')]
    : !eu.equipe ? ['Agora cadastre os funcionários.', 'Cadastrar funcionário', abrirCadastro('#d-usuario')]
    : !eu.escalas ? ['Escolha os dias de trabalho e folga da equipe.', 'Escolher folgas', async () => { await abrir('folgas'); $('#definir-escala').open = true; }] : null;
  $('#passo').hidden = !passo;
  if (passo) { $('#passo p').textContent = passo[0]; $('#passo button').textContent = passo[1]; $('#passo button').onclick = passo[2]; }
}
// Locais no cadastro de pessoa: um só para funcionário e cliente, vários para supervisor
function locais() {
  const papel = $('#f-usuario [name=papel]:checked').value, sup = papel === 'supervisor';
  $('#rotulo-locais').textContent = sup ? 'De quais locais a pessoa cuida?' : 'Em qual local?';
  $('#todos').hidden = !sup; if (!sup) $('#todos input').checked = false;
  $('#locais').hidden = $('#todos input').checked;
  $('#locais').replaceChildren(...(eu.clientes.length ? eu.clientes.map(c => el('label', {}, el('input', { type: sup ? 'checkbox' : 'radio', name: 'clientes', value: c.id, required: !sup, checked: eu.clientes.length === 1 }), el('span', { textContent: c.nome })))
    : [paragrafo('Cadastre primeiro um local de trabalho.')]));
}
document.querySelectorAll('#f-usuario [name=papel]').forEach(r => { r.onchange = locais; });
$('#todos input').onchange = () => { $('#locais').hidden = $('#todos input').checked; };
// Sugere o login pelo nome: "José da Silva" vira jose.silva
let loginDigitado = false;
$('#f-usuario [name=login]').oninput = () => { loginDigitado = true; };
$('#f-usuario [name=nome]').oninput = ev => {
  const p = ev.target.value.normalize('NFD').replace(/[^A-Za-z ]/g, '').toLowerCase().split(' ').filter(Boolean);
  if (!loginDigitado) $('#f-usuario [name=login]').value = p.length > 1 ? `${p[0]}.${p.at(-1)}` : p[0] ?? '';
};
const PALAVRAS = 'bola casa gato lua mesa pato rio sol uva vaca pipa foca milho navio lago porta cama dado fogo janela limao praia sapo tigre ponte livro nuvem banco carro folha pedra trem'.split(' ');
document.querySelectorAll('.sugerir-senha').forEach(b => { b.onclick = () => {
  const n = crypto.getRandomValues(new Uint32Array(3));
  b.form.querySelector('[name=senha]').value = `${PALAVRAS[n[0] % PALAVRAS.length]}-${PALAVRAS[n[1] % PALAVRAS.length]}-${1000 + n[2] % 9000}`;
}; });
document.querySelectorAll('.ver-senha').forEach(c => { c.onchange = () => c.form.querySelectorAll('[autocomplete$=password]').forEach(i => { i.type = c.checked ? 'text' : 'password'; }); });
// Depois do cadastro, mostra os dados para anotar e deixa enviar o endereço
async function mostrarAcesso(nome, login, senha) {
  const texto = `Olá, ${nome}! Este é o nosso sistema de ponto: ${location.origin}\nSeu login: ${login}\nA senha eu te passo separado.`;
  const r = await janela('Cadastro pronto', [paragrafo('Anote agora. A senha não aparece de novo.'), el('p', { className: 'anotar' }, 'Login: ', el('b', { textContent: login }), el('br'), 'Senha: ', el('b', { textContent: senha }))], [['Enviar o endereço pelo WhatsApp', 'zap', 'verde'], ['Já anotei', null]]);
  if (r) window.open('https://wa.me/?text=' + encodeURIComponent(texto), '_blank', 'noopener');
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
const horaCurta = d => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
function verPonto(proximo, ultimo) {
  $('#ultimo').textContent = ultimo ? `Último ponto: ${NOMES[ultimo.tipo].toLowerCase()}, ${new Date(ultimo.dataHora).toDateString() === new Date().toDateString() ? 'hoje' : new Date(ultimo.dataHora).toLocaleDateString('pt-BR')} às ${horaCurta(ultimo.dataHora)}.` : 'Você ainda não bateu ponto.';
  $('#bater-agora').textContent = 'Registrar ' + NOMES[proximo].toLowerCase(); $('#bater-agora').onclick = () => baterPonto(proximo);
  $('#bater-outros').replaceChildren(...Object.keys(NOMES).filter(t => t !== proximo).map(t => el('button', { type: 'button', className: 'claro', textContent: NOMES[t], onclick: () => baterPonto(t) })));
}
async function baterPonto(tipo) {
  if (!await janela(`Registrar ${NOMES[tipo].toLowerCase()} agora?`, paragrafo('Se o celular perguntar, permita a localização.'), [['Sim, registrar', true, 'verde'], ['Não', false, 'claro']])) return;
  const botoes = document.querySelectorAll('#bater button'); botoes.forEach(b => { b.disabled = true; });
  $('#bater-agora').textContent = 'Aguarde, registrando...';
  let r, motivo, gps;
  try { ({ motivo, ...gps } = await posicao()); r = await api('pontos', { tipo, ...gps }); eu.proximo = r.proximo; eu.ultimo = { tipo, dataHora: r.dataHora }; }
  catch (e) { await janela('O ponto NÃO foi registrado', paragrafo(`${e instanceof TypeError ? 'Parece que você está sem internet.' : e.message} Tente de novo.`), [['Entendi', null]]); }
  verPonto(eu.proximo, eu.ultimo); botoes.forEach(b => { b.disabled = false; });
  if (!r) return;
  if (atual === 'ponto') carregar('ponto').catch(() => {});
  await janela('Ponto registrado!', [el('p', { className: 'hora-feita', textContent: horaCurta(r.dataHora) }), paragrafo(NOMES[tipo]), paragrafo(gps.lat != null ? 'Com localização.' : `SEM localização: ${motivo}.`)], [['Pronto', null, 'verde']]);
}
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
  $('#folga-dica').textContent = 'Os dias com * foram trocados à mão.' + (r.editavel && e ? ' Toque em um dia para trocar entre trabalho e folga.' : !r.editavel && gestor() ? ' Você pode ver estas folgas, mas não mudar.' : '');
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
aoEnviar('#login', async f => { await api('login', Object.fromEntries(f)); aviso(''); $('#login [name=senha]').type = 'password'; await iniciar(); });
aoEnviar('#f-manual', async f => {
  await api('pontos/manual', { ...Object.fromEntries(f), dataHora: new Date(f.get('dataHora')).toISOString() });
  await carregar('ponto'); aviso('Registro incluído.');
});
aoEnviar('#f-escala', async f => { await api('escala/' + $('#folga-pessoa').value, { tipo: f.get('tipo'), inicio: f.get('inicio'), folgas: f.getAll('folgas') }); }, async () => { await carregar('folgas'); aviso('Escala salva.'); });
aoEnviar('#f-saude', async f => { if (!f.get('atestado')?.size) f.delete('atestado'); await api('avisos', f); }, async () => { await carregar('saude'); aviso('Aviso enviado. Melhoras!'); });
aoEnviar('#material form', async f => { await api('materiais', Object.fromEntries(f)); await carregar('material'); aviso('Solicitação enviada.'); });
aoEnviar('#ocorrencia form', async f => { await api('ocorrencias', f); await carregar('ocorrencia'); aviso('Ocorrência registrada.'); });
aoEnviar('#f-dados', async f => { await api('empresa', Object.fromEntries(f)); }, async () => { await iniciar(); aviso('Dados da empresa salvos.'); });
aoEnviar('#f-cliente', async f => { await api('clientes', Object.fromEntries(f)); await iniciar(); aviso('Local cadastrado.'); $('#d-cliente').open = false; });
let novo;
aoEnviar('#f-usuario', async f => { novo = Object.fromEntries(f); novo.id = (await api('usuarios', { ...novo, clientes: f.getAll('clientes') })).id; }, async () => { loginDigitado = false; $('#d-usuario').open = false; await iniciar(); await mostrarAcesso(novo.nome, novo.login, novo.senha); if (novo.papel === 'supervisor') { abrirPermissao = novo.id; await abrir('permissoes'); } });
$('#novo-supervisor').onclick = async () => { await abrir('cadastro'); $('#d-usuario').open = true; $('#f-usuario [value=supervisor]').checked = true; locais(); $('#d-usuario').scrollIntoView(); };
$('#sair').onclick = async () => {
  if (!await janela('Quer mesmo sair?', paragrafo('Para entrar de novo você vai precisar do login e da senha. Os avisos param neste aparelho.'), [['Ficar', false, 'verde'], ['Sair', true, 'claro']])) return;
  const i = await inscricao().catch(() => null);
  await api('sair', { endpoint: i?.endpoint }); await i?.unsubscribe().catch(() => {}); location.replace('/');
};
// Avisos no celular
const temAvisos = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const inscricao = async () => (temAvisos ? (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() : null);
const iphone = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let instalador;
addEventListener('beforeinstallprompt', ev => { ev.preventDefault(); instalador = ev; $('#instalar').hidden = false; });
$('#instalar').onclick = async () => { await instalador.prompt(); $('#instalar').hidden = true; };
async function verAvisos() {
  const i = await inscricao().catch(() => null), ligado = !!i && Notification.permission === 'granted';
  if (ligado) api('notificacoes/ativar', { endpoint: i.endpoint }).catch(() => {});
  $('#ativar-texto').textContent = ligado ? 'Os avisos estão ligados neste aparelho.' : iphone && !temAvisos ? 'No iPhone: toque em Compartilhar, depois em "Adicionar à Tela de Início". Abra o Bate-Ponto por lá e volte aqui.'
    : !temAvisos ? 'Este navegador não recebe avisos. Tente pelo Chrome.' : Notification.permission === 'denied' ? 'Os avisos estão bloqueados. Libere as notificações deste site nas configurações do navegador.' : 'Receba os avisos mesmo com o sistema fechado.';
  $('#ativar-avisos').hidden = ligado || !temAvisos; $('#testar-avisos').hidden = !ligado;
}
$('#ativar-avisos').onclick = async ev => {
  const b = ev.currentTarget; b.disabled = true;
  try {
    if (await Notification.requestPermission() === 'granted') {
      await navigator.serviceWorker.register('/sw.js'); const reg = await navigator.serviceWorker.ready;
      const chave = Uint8Array.from(atob(eu.chave.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
      const i = await reg.pushManager.getSubscription() ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chave });
      await api('notificacoes/ativar', { endpoint: i.endpoint }); aviso('Avisos ligados. Toque em "Testar aviso".');
    }
  } catch (e) { aviso('Não deu para ligar os avisos: ' + e.message); }
  b.disabled = false; await verAvisos();
};
$('#testar-avisos').onclick = ev => { const b = ev.currentTarget; b.disabled = true; api('notificacoes/teste', {}).then(() => aviso('Aviso enviado. Deve aparecer em alguns segundos.'), e => aviso(e.message)).finally(() => { b.disabled = false; }); };
if (temAvisos) navigator.serviceWorker.addEventListener('message', ev => { if (eu && abas.includes(ev.data?.aba)) abrir(ev.data.aba); });
aoEnviar('#f-empresa', async f => { novo = Object.fromEntries(f); const { id } = await api('empresas', novo); await trocar(id); }, async () => { $('#d-empresa').open = false; await mostrarAcesso(novo.nome, novo.login, novo.senha); });
iniciar().catch(() => {});

const path = require('path'), fs = require('fs'), crypto = require('crypto');
const express = require('express'), multer = require('multer');
const { DatabaseSync } = require('node:sqlite');

const app = express();
// O endereço HTTPS chega por um programa neste mesmo computador, que informa o IP de quem acessou
app.set('trust proxy', 'loopback');
app.disable('x-powered-by');
app.use((req, res, next) => { res.set({ 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }); next(); });
const UP = path.join(__dirname, 'uploads'); fs.mkdirSync(UP, { recursive: true });
const db = new DatabaseSync(path.join(__dirname, 'bateponto2.db'));
db.exec(`
CREATE TABLE IF NOT EXISTS empresas(id INTEGER PRIMARY KEY, nome TEXT);
CREATE TABLE IF NOT EXISTS clientes(id INTEGER PRIMARY KEY, empresa_id INT, nome TEXT);
CREATE TABLE IF NOT EXISTS usuarios(id INTEGER PRIMARY KEY, empresa_id INT, nome TEXT, login TEXT UNIQUE, senha TEXT, papel TEXT, cliente_id INT, todos INT DEFAULT 0);
CREATE TABLE IF NOT EXISTS acessos(usuario_id INT, cliente_id INT);
CREATE TABLE IF NOT EXISTS sessoes(token TEXT PRIMARY KEY, usuario_id INT, expira INT);
CREATE TABLE IF NOT EXISTS pontos(id INTEGER PRIMARY KEY, usuario_id INT, tipo TEXT, dataHora TEXT, lat REAL, lng REAL, precisao REAL);
CREATE TABLE IF NOT EXISTS materiais(id INTEGER PRIMARY KEY, usuario_id INT, item TEXT, quantidade INT, observacao TEXT);
CREATE TABLE IF NOT EXISTS ocorrencias(id INTEGER PRIMARY KEY, cliente_id INT, usuario_id INT, descricao TEXT, urgencia TEXT, status TEXT, dataHora TEXT);
CREATE TABLE IF NOT EXISTS anexos(id INTEGER PRIMARY KEY, ocorrencia_id INT, arquivo TEXT, mime TEXT);
CREATE TABLE IF NOT EXISTS escalas(id INTEGER PRIMARY KEY, usuario_id INT, tipo TEXT, inicio TEXT, folgas TEXT, autor_id INT, dataHora TEXT);
CREATE TABLE IF NOT EXISTS excecoes(usuario_id INT, dia TEXT, estado TEXT, autor_id INT, dataHora TEXT, PRIMARY KEY(usuario_id, dia));
CREATE TABLE IF NOT EXISTS avisos(id INTEGER PRIMARY KEY, usuario_id INT, inicio TEXT, fim TEXT, mensagem TEXT, status TEXT DEFAULT 'Pendente', visto_por INT, dataHora TEXT);
CREATE TABLE IF NOT EXISTS atestados(id INTEGER PRIMARY KEY, aviso_id INT, arquivo TEXT, mime TEXT, dataHora TEXT);
CREATE TABLE IF NOT EXISTS chaves(id INTEGER PRIMARY KEY CHECK(id=1), publica TEXT, privada TEXT);
CREATE TABLE IF NOT EXISTS inscricoes(endpoint TEXT PRIMARY KEY, usuario_id INT, site TEXT, ultima INT, dataHora TEXT);
CREATE TABLE IF NOT EXISTS notificacoes(id INTEGER PRIMARY KEY, usuario_id INT, texto TEXT, aba TEXT, dataHora TEXT);
CREATE TABLE IF NOT EXISTS folgas_de(supervisor_id INT, usuario_id INT, PRIMARY KEY(supervisor_id,usuario_id));
CREATE TABLE IF NOT EXISTS ajustes(id INTEGER PRIMARY KEY, ponto_id INT, autor_id INT, acao TEXT, antes TEXT, depois TEXT, motivo TEXT, dataHora TEXT);
`);
for (const c of ['usuarios ADD ativo INT DEFAULT 1', 'materiais ADD dataHora TEXT', "materiais ADD status TEXT DEFAULT 'Pendente'", 'pontos ADD anulado INT DEFAULT 0',
  'pontos ADD manual INT DEFAULT 0', 'pontos ADD origem INT',
  // Permissões do supervisor. folgas: 'locais' (todos dos locais dele), 'escolhidos' (tabela folgas_de) ou 'nenhum'
  'usuarios ADD total INT DEFAULT 0', 'usuarios ADD atestados INT DEFAULT 0', "usuarios ADD folgas TEXT DEFAULT 'locais'"]) try { db.exec('ALTER TABLE ' + c); } catch {}
// A marcação original não pode ser alterada nem apagada
db.exec(`
CREATE TRIGGER IF NOT EXISTS pontos_fixo_u BEFORE UPDATE OF usuario_id,tipo,dataHora,lat,lng,precisao,manual,origem ON pontos BEGIN SELECT RAISE(ABORT, 'registro permanente'); END;
CREATE TRIGGER IF NOT EXISTS pontos_fixo_d BEFORE DELETE ON pontos BEGIN SELECT RAISE(ABORT, 'registro permanente'); END;
`);
const all = (s, ...a) => db.prepare(s).all(...a);
const get = (s, ...a) => db.prepare(s).get(...a);
const run = (s, ...a) => db.prepare(s).run(...a);

const hash = (senha, sal = crypto.randomBytes(16).toString('hex')) => `${sal}:${crypto.scryptSync(senha, sal, 64).toString('hex')}`;
const confere = (senha, salvo) => crypto.timingSafeEqual(Buffer.from(hash(senha, salvo.split(':')[0])), Buffer.from(salvo));
const novoUsuario = (emp, nome, login, senha, papel, cli = null, todos = 0) =>
  run('INSERT INTO usuarios(empresa_id,nome,login,senha,papel,cliente_id,todos) VALUES(?,?,?,?,?,?,?)', emp, nome, login, hash(senha), papel, cli, todos).lastInsertRowid;

const SENHA_TESTE = 'teste1234';
const senhaRuim = s => (s.length < 8 ? 'A senha precisa de 8 caracteres.' : s === SENHA_TESTE ? 'Escolha uma senha diferente da senha de teste.' : '');
const deFora = req => !!req.headers['x-forwarded-for'] || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip);

// Primeiro acesso: o login geral cadastra as empresas, e cada empresa cadastra clientes, supervisores e funcionários
if (!get("SELECT 1 FROM usuarios WHERE papel='geral'")) novoUsuario(null, 'Administrador geral', 'geral', 'teste1234', 'geral');

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
const falha = (res, msg, cod = 400) => res.status(cod).json({ erro: msg });
const texto = v => (typeof v === 'string' ? v.trim().slice(0, 500) : '');
const cookie = req => /(?:^|; )s=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1] ?? '';

const transacao = f => { db.exec('BEGIN'); try { const r = f(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };

// Notificações no celular (Web Push). O envio vai vazio: o aparelho busca o texto aqui, e nenhum dado passa pelo serviço do navegador
if (!get('SELECT 1 FROM chaves')) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }), j = publicKey.export({ format: 'jwk' });
  run('INSERT INTO chaves VALUES(1,?,?)', Buffer.concat([Buffer.from([4]), Buffer.from(j.x, 'base64url'), Buffer.from(j.y, 'base64url')]).toString('base64url'), privateKey.export({ format: 'pem', type: 'pkcs8' }));
}
const chaves = get('SELECT * FROM chaves');
// Só os serviços de notificação dos navegadores: impede usar o servidor para acessar outros endereços
const servicoOk = v => { try { const u = new URL(v); return u.protocol === 'https:' && !u.port && /^(fcm\.googleapis\.com|([\w-]+\.)*push\.services\.mozilla\.com|([\w-]+\.)+notify\.windows\.com|([\w-]+\.)*push\.apple\.com)$/.test(u.hostname); } catch { return false; } };
const enviarPush = async i => {
  const b = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const corpo = `${b({ typ: 'JWT', alg: 'ES256' })}.${b({ aud: new URL(i.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 36e3, sub: i.site })}`;
  const assinatura = crypto.sign('sha256', Buffer.from(corpo), { key: chaves.privada, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  const r = await fetch(i.endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000), headers: { TTL: '86400', Urgency: 'high', Authorization: `vapid t=${corpo}.${assinatura}, k=${chaves.publica}` } });
  // Aparelho que não recebe mais
  if (r.status === 404 || r.status === 410) run('DELETE FROM inscricoes WHERE endpoint=?', i.endpoint);
  else if (!r.ok) console.error('Notificação recusada:', r.status);
  return r.status;
};
const notificar = (ids, texto, aba) => Promise.all(ids.flatMap(id => {
  run('INSERT INTO notificacoes(usuario_id,texto,aba,dataHora) VALUES(?,?,?,?)', id, texto, aba, new Date().toISOString());
  return all('SELECT i.* FROM inscricoes i JOIN usuarios u ON u.id=i.usuario_id WHERE i.usuario_id=? AND u.ativo=1', id).map(i => enviarPush(i).catch(e => { console.error('Falha ao notificar:', e.message); return 0; }));
}));
// Junta várias trocas seguidas em um aviso só
const espera = new Map();
const folgasMudaram = id => { clearTimeout(espera.get(id)); espera.set(id, setTimeout(() => { espera.delete(id); notificar([id], 'Suas folgas mudaram. Toque para ver.', 'folgas'); }, 60000)); };
// Supervisor com acesso total age como a empresa. "delegado" guarda o que continua só com o login principal
const efetivo = u => (u?.papel === 'supervisor' && u.total ? { ...u, papel: 'empresa', delegado: true } : u);
const gestoresDe = (empresa, filtro) => all("SELECT * FROM usuarios WHERE empresa_id=? AND ativo=1 AND papel IN ('empresa','supervisor')", empresa).map(efetivo).filter(filtro).map(g => g.id);
const chefesDe = u => gestoresDe(u.empresa_id, g => g.id !== u.id && corrigiveis(g).some(p => p.id === u.id));
// Chamado pelo aparelho ao receber a notificação. O endereço da inscrição é secreto e vale como identificação
app.post('/notificacoes/novas', (req, res) => {
  const i = get('SELECT i.* FROM inscricoes i JOIN usuarios u ON u.id=i.usuario_id WHERE i.endpoint=? AND u.ativo=1', String(req.body?.endpoint ?? ''));
  if (!i) return res.json([]);
  const novas = all('SELECT id,texto,aba FROM notificacoes WHERE usuario_id=? AND id>? ORDER BY id DESC LIMIT 5', i.usuario_id, i.ultima);
  if (novas.length) run('UPDATE inscricoes SET ultima=? WHERE endpoint=?', novas[0].id, i.endpoint);
  res.json(novas.reverse());
});

const tentativas = new Map();
app.post('/api/login', (req, res) => {
  // Conta por IP e login: o erro de uma pessoa não bloqueia as outras na mesma rede
  // Maiúsculas e minúsculas não importam: o teclado do celular troca sozinho
  const u = get('SELECT * FROM usuarios WHERE login=? COLLATE NOCASE', texto(req.body?.login));
  // De fora, os erros no login geral contam juntos, venham de onde vierem
  const chave = u?.papel === 'geral' && deFora(req) ? 'geral' : `${req.ip}|${texto(req.body?.login).toLowerCase()}`;
  const t = tentativas.get(chave) ?? { n: 0, ate: Date.now() + 9e5 };
  if (Date.now() > t.ate) { t.n = 0; t.ate = Date.now() + 9e5; }
  if (t.n >= 10) return falha(res, 'Muitas tentativas. Espere 15 minutos.', 429);
  if (!u || !confere(String(req.body?.senha ?? ''), u.senha) || !u.ativo) {
    t.n++; tentativas.set(chave, t);
    return falha(res, 'Login ou senha incorretos.', 401);
  }
  tentativas.delete(chave);
  // A senha de teste é conhecida: só entra neste computador
  if (deFora(req) && req.body.senha === SENHA_TESTE) return falha(res, 'Este login ainda usa a senha de teste. Troque a senha no computador do sistema para entrar por aqui.', 403);
  const token = crypto.randomBytes(32).toString('hex');
  // No celular a pessoa fica conectada por 30 dias. O login geral vê todas as empresas e dura só 12 horas
  const dura = u.papel === 'geral' ? 432e5 : 30 * 864e5;
  run('INSERT INTO sessoes VALUES(?,?,?)', token, u.id, Date.now() + dura);
  res.cookie('s', token, { httpOnly: true, sameSite: 'strict', secure: req.secure, maxAge: dura }).json({ ok: true });
});

app.use(['/api', '/anexos', '/atestados'], (req, res, next) => {
  req.u = get('SELECT u.* FROM sessoes s JOIN usuarios u ON u.id=s.usuario_id WHERE s.token=? AND s.expira>? AND u.ativo=1', cookie(req), Date.now());
  req.u = efetivo(req.u);
  // O login geral atua como a empresa escolhida
  if (req.u?.papel === 'geral') req.u = { ...req.u, papel: 'empresa', geral: true, empresa_id: get('SELECT id FROM empresas WHERE id=?', Number(/(?:^|; )emp=(\d+)/.exec(req.headers.cookie)?.[1]) || 0)?.id ?? 0 };
  req.u ? next() : falha(res, 'Entre novamente.', 401);
});
app.post('/api/sair', (req, res) => { run('DELETE FROM inscricoes WHERE endpoint=? AND usuario_id=?', String(req.body?.endpoint ?? ''), req.u.id); run('DELETE FROM sessoes WHERE token=?', cookie(req)); res.clearCookie('s').json({ ok: true }); });

app.post('/api/senha', (req, res) => {
  const nova = String(req.body?.nova ?? '');
  if (!confere(String(req.body?.atual ?? ''), req.u.senha)) return falha(res, 'A senha atual não confere.');
  if (senhaRuim(nova)) return falha(res, senhaRuim(nova));
  run('UPDATE usuarios SET senha=? WHERE id=?', hash(nova), req.u.id);
  // Sai dos outros aparelhos
  run('DELETE FROM sessoes WHERE usuario_id=? AND token<>?', req.u.id, cookie(req));
  res.json({ ok: true });
});

app.post('/api/notificacoes/ativar', (req, res) => {
  const endpoint = String(req.body?.endpoint ?? '');
  if (endpoint.length > 1000 || !servicoOk(endpoint)) return falha(res, 'Este navegador não aceita notificações.');
  run('INSERT INTO inscricoes VALUES(?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET usuario_id=excluded.usuario_id, site=excluded.site, ultima=excluded.ultima, dataHora=excluded.dataHora',
    endpoint, req.u.id, `https://${req.hostname}`, get('SELECT MAX(id) n FROM notificacoes').n ?? 0, new Date().toISOString());
  // No máximo 5 aparelhos por pessoa
  run('DELETE FROM inscricoes WHERE usuario_id=? AND endpoint NOT IN (SELECT endpoint FROM inscricoes WHERE usuario_id=? ORDER BY dataHora DESC LIMIT 5)', req.u.id, req.u.id);
  res.json({ ok: true });
});
app.post('/api/notificacoes/teste', async (req, res) => {
  const r = await notificar([req.u.id], 'Funcionou! Os avisos vão chegar assim.', 'inicio');
  r.some(s => s >= 200 && s < 300) ? res.json({ ok: true }) : falha(res, r.length ? 'O serviço de notificação não respondeu. Tente de novo.' : 'Ative os avisos neste aparelho primeiro.');
});

// Clientes que o usuário pode ver
const meusClientes = u => {
  if (u.papel === 'empresa' || (u.papel === 'supervisor' && u.todos)) return all('SELECT id,nome FROM clientes WHERE empresa_id=?', u.empresa_id);
  if (u.papel === 'supervisor') return all('SELECT c.id,c.nome FROM acessos a JOIN clientes c ON c.id=a.cliente_id WHERE a.usuario_id=?', u.id);
  return all('SELECT id,nome FROM clientes WHERE id=?', u.cliente_id);
};
const ids = u => JSON.stringify(meusClientes(u).map(c => c.id));
const so = (...papeis) => (req, res, next) => (papeis.includes(req.u.papel) ? next() : falha(res, 'Sem permissão.', 403));
const equipe = so('empresa', 'supervisor', 'funcionario');

app.get('/api/eu', (req, res) => res.json({ nome: req.u.nome, papel: req.u.papel, geral: !!req.u.geral, delegado: !!req.u.delegado, empresa: req.u.empresa_id, agora: Date.now(), proximo: sugestao(req.u.id), chave: chaves.publica,
  ultimo: get('SELECT tipo,dataHora FROM pontos WHERE usuario_id=? AND anulado=0 ORDER BY dataHora DESC, id DESC', req.u.id) ?? null,
  equipe: get("SELECT count(*) n FROM usuarios WHERE empresa_id=? AND papel='funcionario'", req.u.empresa_id).n, escalas: get('SELECT count(*) n FROM escalas e JOIN usuarios us ON us.id=e.usuario_id WHERE us.empresa_id=?', req.u.empresa_id).n,
  dadosEmpresa: get('SELECT nome FROM empresas WHERE id=?', req.u.empresa_id) ?? null, empresas: req.u.geral ? all('SELECT id,nome FROM empresas ORDER BY nome') : [], clientes: meusClientes(req.u) }));

// Filtro de ponto e material: empresa tudo; supervisor, os seus clientes e ele mesmo; funcionário, só ele
const registros = (tabela, u) => {
  const base = `SELECT t.*, us.nome autor FROM ${tabela} t JOIN usuarios us ON us.id=t.usuario_id WHERE us.empresa_id=?`;
  const fim = ' ORDER BY t.dataHora DESC, t.id DESC LIMIT 2000';
  if (u.papel === 'empresa' || (u.papel === 'supervisor' && u.todos)) return all(base + fim, u.empresa_id);
  if (u.papel === 'supervisor') return all(base + ' AND (us.id=? OR us.cliente_id IN (SELECT value FROM json_each(?)))' + fim, u.empresa_id, u.id, ids(u));
  return all(base + ' AND us.id=?' + fim, u.empresa_id, u.id);
};
// Pessoas cujo ponto o gestor pode corrigir. O supervisor não corrige o próprio ponto
const corrigiveis = u => {
  const base = 'SELECT id,nome FROM usuarios WHERE empresa_id=?';
  if (u.papel === 'empresa') return all(base + " AND papel<>'cliente' ORDER BY nome", u.empresa_id).filter(p => !u.delegado || p.id !== u.id);
  if (u.papel !== 'supervisor') return [];
  return all(base + " AND papel='funcionario' AND cliente_id IN (SELECT value FROM json_each(?)) ORDER BY nome", u.empresa_id, ids(u));
};
// Pessoas cujas folgas o gestor pode mudar
const folgaveis = u => {
  const lista = corrigiveis(u);
  if (u.papel !== 'supervisor' || u.folgas === 'locais') return lista;
  const escolhidos = u.folgas === 'escolhidos' ? all('SELECT usuario_id id FROM folgas_de WHERE supervisor_id=?', u.id).map(p => p.id) : [];
  return lista.filter(p => escolhidos.includes(p.id));
};
app.get('/api/equipe', so('empresa', 'supervisor'), (req, res) => res.json(corrigiveis(req.u)));
// Pessoas cujo ponto o usuário pode ver
const visiveis = u => {
  const lista = corrigiveis(u);
  return u.geral || lista.some(p => p.id === u.id) ? lista : [{ id: u.id, nome: u.nome }, ...lista];
};
app.get('/api/pessoas', equipe, (req, res) => res.json(visiveis(req.u)));
app.get('/api/pontos', equipe, (req, res) => res.json(registros('pontos', req.u)));
app.get('/api/materiais', equipe, (req, res) => res.json(registros('materiais', req.u)));

const proximos = { '': ['Entrada'], Entrada: ['Pausa', 'Saída'], Pausa: ['Retorno'], Retorno: ['Pausa', 'Saída'], 'Saída': ['Entrada'] };
// Depois deste tempo sem registro, a jornada anterior é dada como esquecida
const ESQUECIDO = 16 * 36e5;
// Só sugere o próximo tipo. Nenhuma marcação é recusada; o que ficar fora de ordem aparece como "Conferir"
const sugestao = id => {
  const u = get('SELECT tipo,dataHora FROM pontos WHERE usuario_id=? AND anulado=0 ORDER BY dataHora DESC, id DESC', id);
  if (!u || Date.now() - Date.parse(u.dataHora) > ESQUECIDO) return 'Entrada';
  return { Entrada: 'Pausa', Pausa: 'Retorno', Retorno: 'Saída', 'Saída': 'Entrada' }[u.tipo];
};
app.post('/api/pontos', equipe, (req, res) => {
  if (req.u.geral) return falha(res, 'O login geral não registra ponto.', 403);
  const { tipo, lat, lng, precisao } = req.body ?? {};
  if (!['Entrada', 'Pausa', 'Retorno', 'Saída'].includes(tipo)) return falha(res, 'Escolha o tipo de registro.');
  const gps = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const local = [gps ? lat : null, gps ? lng : null, gps && Number.isFinite(precisao) ? precisao : null];
  const agora = new Date().toISOString();
  run('INSERT INTO pontos(usuario_id,tipo,dataHora,lat,lng,precisao) VALUES(?,?,?,?,?,?)', req.u.id, tipo, agora, ...local);
  const hoje = diaLocal(agora);
  if (tipo === 'Entrada' && (get('SELECT estado FROM excecoes WHERE usuario_id=? AND dia=?', req.u.id, hoje)?.estado ?? pelaEscala(escalasDe(req.u.id), hoje)) === 'Folga') notificar(chefesDe(req.u), `${req.u.nome} bateu ponto em dia de folga.`, 'resumo');
  res.json({ ok: true, dataHora: agora, proximo: sugestao(req.u.id) });
});

// Correções: a marcação original nunca muda. Ela é desconsiderada e, se preciso, outra é incluída, com autor e motivo em "ajustes"
const ajustar = (pontoId, autorId, acao, antes, depois, motivo) =>
  run('INSERT INTO ajustes(ponto_id,autor_id,acao,antes,depois,motivo,dataHora) VALUES(?,?,?,?,?,?,?)', pontoId, autorId, acao, JSON.stringify(antes), JSON.stringify(depois), motivo, new Date().toISOString());
const lerCorrecao = b => {
  const motivo = texto(b?.motivo), ms = typeof b?.dataHora === 'string' ? Date.parse(b.dataHora) : NaN;
  if (!motivo) return { erro: 'Informe o motivo da correção.' };
  if (b.anular === true) return { motivo };
  if (!['Entrada', 'Pausa', 'Retorno', 'Saída'].includes(b.tipo) || Number.isNaN(ms)) return { erro: 'Informe o tipo, a data e a hora.' };
  if (ms > Date.now()) return { erro: 'A data e a hora não podem estar no futuro.' };
  return { motivo, novo: { tipo: b.tipo, dataHora: new Date(ms).toISOString() } };
};
app.post('/api/pontos/manual', so('empresa', 'supervisor'), (req, res) => {
  const pessoa = corrigiveis(req.u).find(p => p.id === Number(req.body?.usuario_id));
  if (!pessoa) return falha(res, 'Sem permissão para corrigir o ponto desta pessoa.', 403);
  const { erro, motivo, novo } = lerCorrecao(req.body);
  if (erro || !novo) return falha(res, erro ?? 'Informe o tipo, a data e a hora.');
  transacao(() => {
    const id = run('INSERT INTO pontos(usuario_id,tipo,dataHora,manual) VALUES(?,?,?,1)', pessoa.id, novo.tipo, novo.dataHora).lastInsertRowid;
    ajustar(id, req.u.id, 'Incluído', null, novo, motivo);
  });
  res.json({ ok: true });
});
app.post('/api/pontos/:id/corrigir', so('empresa', 'supervisor'), (req, res) => {
  const p = get('SELECT * FROM pontos WHERE id=?', Number(req.params.id));
  if (!p || !corrigiveis(req.u).some(c => c.id === p.usuario_id)) return falha(res, 'Sem permissão para corrigir este ponto.', 403);
  if (p.anulado) return falha(res, 'Este registro já foi desconsiderado.');
  const { erro, motivo, novo } = lerCorrecao(req.body);
  if (erro) return falha(res, erro);
  const antes = { tipo: p.tipo, dataHora: p.dataHora };
  if (novo && novo.tipo === antes.tipo && novo.dataHora === antes.dataHora) return falha(res, 'Nada para alterar.');
  transacao(() => {
    run('UPDATE pontos SET anulado=1 WHERE id=?', p.id);
    ajustar(p.id, req.u.id, 'Desconsiderado', antes, null, motivo);
    if (!novo) return;
    const id = run('INSERT INTO pontos(usuario_id,tipo,dataHora,manual,origem) VALUES(?,?,?,1,?)', p.usuario_id, novo.tipo, novo.dataHora, p.origem ?? p.id).lastInsertRowid;
    ajustar(id, req.u.id, 'Incluído', antes, novo, motivo);
  });
  res.json({ ok: true });
});

// Junta os registros de uma pessoa (em ordem) em jornadas, da Entrada até a Saída
const jornadas = pontos => {
  const lista = []; let j = null;
  const fechar = situacao => { lista.push({ inicio: j.inicio, fim: j.fim, trabalhado: j.trabalhado, pausa: j.pausa, marcas: j.marcas, situacao: j.erro ? 'Conferir' : situacao }); j = null; };
  for (const p of pontos) {
    const t = Date.parse(p.dataHora);
    if (p.tipo === 'Entrada' && j) { j.erro = true; fechar(); }
    if (!j) j = { inicio: p.dataHora, fim: null, trabalhado: 0, pausa: 0, tipo: '', desde: t, marcas: [] };
    j.marcas.push(p);
    if (!proximos[j.tipo].includes(p.tipo)) j.erro = true;
    if (['Entrada', 'Retorno'].includes(j.tipo)) j.trabalhado += t - j.desde;
    else if (j.tipo === 'Pausa') j.pausa += t - j.desde;
    j.tipo = p.tipo; j.desde = t;
    if (p.tipo === 'Saída') { j.fim = p.dataHora; fechar('Completa'); }
  }
  if (j) { if (Date.now() - j.desde > ESQUECIDO) j.erro = true; fechar('Em andamento'); }
  return lista;
};
const iso = ms => new Date(ms).toISOString();
const periodo = req => {
  const de = Date.parse(req.query.de), ate = Date.parse(req.query.ate);
  return ate > de && ate - de <= 32 * 864e5 ? { de, ate } : {};
};
// As consultas usam dois dias de folga em cada ponta, para não cortar jornadas que atravessam a virada do mês
const totalizar = js => js.filter(j => j.situacao === 'Completa').reduce((s, j) => s + j.trabalhado, 0);
const noPeriodo = (js, de, ate) => js.filter(j => Date.parse(j.inicio) >= de && Date.parse(j.inicio) < ate);

// Espelho de ponto de uma pessoa
app.get('/api/espelho/:id', equipe, (req, res) => {
  const { de, ate } = periodo(req), id = Number(req.params.id);
  if (!de) return falha(res, 'Período inválido.');
  if (!visiveis(req.u).some(p => p.id === id)) return falha(res, 'Sem permissão para ver este ponto.', 403);
  const pontos = all(`SELECT p.id,p.tipo,p.dataHora,p.anulado,p.manual,COALESCE(p.lat,o.lat) lat,COALESCE(p.lng,o.lng) lng,COALESCE(p.precisao,o.precisao) precisao,
    p.lat IS NULL AND o.lat IS NOT NULL gpsOriginal FROM pontos p LEFT JOIN pontos o ON o.id=p.origem WHERE p.usuario_id=? AND p.dataHora>=? AND p.dataHora<? ORDER BY p.dataHora, p.id`, id, iso(de - 1728e5), iso(ate + 1728e5));
  const ajustes = new Map();
  for (const a of all('SELECT a.*, us.nome autor FROM ajustes a JOIN usuarios us ON us.id=a.autor_id WHERE a.ponto_id IN (SELECT value FROM json_each(?)) ORDER BY a.id', JSON.stringify(pontos.map(p => p.id))))
    ajustes.set(a.ponto_id, [...(ajustes.get(a.ponto_id) ?? []), { acao: a.acao, autor: a.autor, dataHora: a.dataHora, motivo: a.motivo, antes: JSON.parse(a.antes) }]);
  for (const p of pontos) p.ajustes = ajustes.get(p.id) ?? [];
  const js = noPeriodo(jornadas(pontos.filter(p => !p.anulado)), de, ate);
  res.json({
    empresa: get('SELECT nome FROM empresas WHERE id=?', req.u.empresa_id), pessoa: get('SELECT nome FROM usuarios WHERE id=?', id),
    corrigivel: corrigiveis(req.u).some(p => p.id === id), jornadas: js, total: totalizar(js),
    desconsideradas: pontos.filter(p => p.anulado && Date.parse(p.dataHora) >= de && Date.parse(p.dataHora) < ate),
  });
});
app.get('/api/horas', equipe, (req, res) => {
  const { de, ate } = periodo(req);
  if (!de) return falha(res, 'Período inválido.');
  const pessoas = new Map(visiveis(req.u).map(p => [p.id, p.nome]));
  const porPessoa = new Map();
  for (const p of all('SELECT usuario_id,tipo,dataHora FROM pontos WHERE anulado=0 AND dataHora>=? AND dataHora<? AND usuario_id IN (SELECT value FROM json_each(?)) ORDER BY dataHora, id', iso(de - 1728e5), iso(ate + 1728e5), JSON.stringify([...pessoas.keys()])))
    porPessoa.set(p.usuario_id, [...(porPessoa.get(p.usuario_id) ?? []), p]);
  res.json([...porPessoa].map(([id, pontos]) => {
    const js = noPeriodo(jornadas(pontos), de, ate);
    return { nome: pessoas.get(id), jornadas: js.map(({ marcas, ...j }) => j), total: totalizar(js) };
  }).filter(p => p.jornadas.length).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')));
});

// Calendário de folgas. Dias no formato AAAA-MM-DD
const diaOk = v => { const d = /^\d{4}-\d{2}-\d{2}$/.test(v ?? '') ? new Date(v + 'T00:00:00Z') : null; return !!d && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; };
// 12x36: trabalha um dia e folga o seguinte, contando do primeiro dia de trabalho. 5x2: folga em dois dias fixos da semana
const pelaEscala = (escalas, dia) => {
  const e = escalas.find(e => e.inicio <= dia);
  if (!e) return null;
  if (e.tipo === '12x36') return (Date.parse(dia) - Date.parse(e.inicio)) / 864e5 % 2 ? 'Folga' : 'Trabalho';
  return JSON.parse(e.folgas).includes(new Date(dia).getUTCDay()) ? 'Folga' : 'Trabalho';
};
// A última escala salva vale da data de início em diante; os dias anteriores ficam com a escala que tinham
const escalasDe = id => all('SELECT tipo,inicio,folgas FROM escalas WHERE usuario_id=? ORDER BY id DESC', id);
app.get('/api/escala/:id', equipe, (req, res) => {
  const id = Number(req.params.id), mes = req.query.mes;
  if (!diaOk(mes + '-01')) return falha(res, 'Mês inválido.');
  if (!visiveis(req.u).some(p => p.id === id)) return falha(res, 'Sem permissão para ver esta escala.', 403);
  const escalas = escalasDe(id), dias = [];
  const excecoes = new Map(all('SELECT dia,estado FROM excecoes WHERE usuario_id=? AND substr(dia,1,7)=?', id, mes).map(x => [x.dia, x.estado]));
  for (let i = 1; i <= 31; i++) {
    const dia = `${mes}-${String(i).padStart(2, '0')}`;
    if (diaOk(dia)) { const normal = pelaEscala(escalas, dia), estado = excecoes.get(dia) ?? normal; dias.push({ dia, estado, alterado: estado !== normal }); }
  }
  res.json({ editavel: folgaveis(req.u).some(p => p.id === id), escala: escalas[0] ? { ...escalas[0], folgas: JSON.parse(escalas[0].folgas) } : null, dias });
});
const editaEscala = (req, res, next) => (folgaveis(req.u).some(p => p.id === Number(req.params.id)) ? next() : falha(res, 'Sem permissão para alterar esta escala.', 403));
app.post('/api/escala/:id', so('empresa', 'supervisor'), editaEscala, (req, res) => {
  const { tipo, inicio } = req.body ?? {}, folgas = [...new Set([req.body?.folgas ?? []].flat().map(Number))].sort();
  if (!['5x2', '12x36'].includes(tipo) || !diaOk(inicio)) return falha(res, 'Escolha a escala e a data.');
  if (tipo === '5x2' && (folgas.length !== 2 || !folgas.every(d => Number.isInteger(d) && d >= 0 && d <= 6))) return falha(res, 'Na escala 5x2, marque exatamente dois dias de folga.');
  run('INSERT INTO escalas(usuario_id,tipo,inicio,folgas,autor_id,dataHora) VALUES(?,?,?,?,?,?)', Number(req.params.id), tipo, inicio, JSON.stringify(tipo === '5x2' ? folgas : []), req.u.id, new Date().toISOString());
  folgasMudaram(Number(req.params.id));
  res.json({ ok: true });
});
// Troca um dia só, sem mexer na escala
app.post('/api/escala/:id/dia', so('empresa', 'supervisor'), editaEscala, (req, res) => {
  const id = Number(req.params.id), { dia, estado } = req.body ?? {};
  if (!diaOk(dia) || !['Folga', 'Trabalho'].includes(estado)) return falha(res, 'Dia inválido.');
  if (pelaEscala(escalasDe(id), dia) === estado) run('DELETE FROM excecoes WHERE usuario_id=? AND dia=?', id, dia);
  else run('INSERT INTO excecoes VALUES(?,?,?,?,?) ON CONFLICT(usuario_id,dia) DO UPDATE SET estado=excluded.estado, autor_id=excluded.autor_id, dataHora=excluded.dataHora', id, dia, estado, req.u.id, new Date().toISOString());
  folgasMudaram(id);
  res.json({ ok: true });
});

app.post('/api/materiais', equipe, (req, res) => {
  if (req.u.geral) return falha(res, 'O login geral não pede material.', 403);
  const item = texto(req.body?.item), qtd = Number(req.body?.quantidade);
  if (!item || !Number.isSafeInteger(qtd) || qtd < 1) return falha(res, 'Informe o item e uma quantidade maior que zero.');
  run('INSERT INTO materiais(usuario_id,item,quantidade,observacao,dataHora) VALUES(?,?,?,?,?)', req.u.id, item, qtd, texto(req.body?.observacao), new Date().toISOString());
  notificar(chefesDe(req.u), `${req.u.nome} pediu material: ${qtd} × ${item}.`, 'material');
  res.json({ ok: true });
});

app.get('/api/ocorrencias', (req, res) => {
  const proprias = req.u.papel === 'funcionario';
  const lista = all(`SELECT o.*, c.nome cliente, us.nome autor FROM ocorrencias o JOIN clientes c ON c.id=o.cliente_id JOIN usuarios us ON us.id=o.usuario_id
    WHERE ${proprias ? 'o.usuario_id=?' : 'o.cliente_id IN (SELECT value FROM json_each(?))'} ORDER BY o.id DESC LIMIT 2000`, proprias ? req.u.id : ids(req.u));
  res.json(lista.map(o => ({ ...o, anexos: all('SELECT id,mime FROM anexos WHERE ocorrencia_id=?', o.id) })));
});

const TIPOS = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'video/mp4', 'video/webm', 'video/quicktime'];
const upload = multer({ dest: UP, limits: { fileSize: 50 * 1024 * 1024, files: 5 },
  fileFilter: (req, f, cb) => (TIPOS.includes(f.mimetype) ? cb(null, true) : cb(new Error('Formato não aceito.'))) });
app.post('/api/ocorrencias', equipe, upload.array('anexos'), (req, res) => {
  const { urgencia, cliente_id } = req.body, descricao = texto(req.body.descricao);
  const cli = meusClientes(req.u).find(c => c.id === Number(cliente_id));
  if (!cli || !descricao || !['Baixa', 'Média', 'Alta'].includes(urgencia)) {
    for (const f of req.files) fs.unlinkSync(f.path);
    return falha(res, 'Preencha cliente, descrição e urgência.');
  }
  const id = run('INSERT INTO ocorrencias(cliente_id,usuario_id,descricao,urgencia,status,dataHora) VALUES(?,?,?,?,?,?)',
    cli.id, req.u.id, descricao, urgencia, 'Pendente', new Date().toISOString()).lastInsertRowid;
  for (const f of req.files) run('INSERT INTO anexos(ocorrencia_id,arquivo,mime) VALUES(?,?,?)', id, f.filename, f.mimetype);
  notificar(gestoresDe(req.u.empresa_id, g => g.id !== req.u.id && meusClientes(g).some(c => c.id === cli.id)), `Problema em ${cli.nome} (urgência ${urgencia.toLowerCase()}).`, 'ocorrencia');
  res.json({ ok: true });
});
app.post('/api/ocorrencias/:id/resolver', so('empresa', 'supervisor'), (req, res) => {
  const r = run("UPDATE ocorrencias SET status='Resolvida' WHERE id=? AND cliente_id IN (SELECT value FROM json_each(?))", Number(req.params.id), ids(req.u));
  r.changes ? res.json({ ok: true }) : falha(res, 'Não encontrada.', 404);
});
app.get('/anexos/:id', (req, res) => {
  const a = get('SELECT a.*, o.cliente_id, o.usuario_id FROM anexos a JOIN ocorrencias o ON o.id=a.ocorrencia_id WHERE a.id=?', Number(req.params.id));
  const pode = a && (req.u.papel === 'funcionario' ? a.usuario_id === req.u.id : meusClientes(req.u).some(c => c.id === a.cliente_id));
  if (!pode) return falha(res, 'Não encontrado.', 404);
  res.sendFile(path.join(UP, a.arquivo), { headers: { 'Content-Type': a.mime, 'X-Content-Type-Options': 'nosniff' } });
});

// Avisos de saúde. Atestado é dado sensível (LGPD): só o próprio funcionário, a empresa e o supervisor que ela autorizar abrem o arquivo
const uploadAtestado = multer({ dest: UP, limits: { fileSize: 50 * 1024 * 1024, files: 5 },
  fileFilter: (req, f, cb) => (['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'].includes(f.mimetype) ? cb(null, true) : cb(new Error('Formato não aceito.'))) }).array('atestado');
const veAtestado = (u, dono) => u.id === dono || (u.papel === 'empresa' && !u.geral && (!u.delegado || u.atestados) && corrigiveis(u).some(p => p.id === dono));
const guardarAtestados = (aviso, arquivos) => { for (const f of arquivos) run('INSERT INTO atestados(aviso_id,arquivo,mime,dataHora) VALUES(?,?,?,?)', aviso, f.filename, f.mimetype, new Date().toISOString()); };
const periodoOk = (inicio, fim) => diaOk(inicio) && diaOk(fim) && fim >= inicio && Date.parse(fim) - Date.parse(inicio) <= 366 * 864e5;
app.get('/api/avisos', equipe, (req, res) => {
  const meus = JSON.stringify([req.u.id, ...corrigiveis(req.u).map(p => p.id)]);
  res.json(all(`SELECT a.*, u.nome autor, v.nome visto FROM avisos a JOIN usuarios u ON u.id=a.usuario_id LEFT JOIN usuarios v ON v.id=a.visto_por
    WHERE a.usuario_id IN (SELECT value FROM json_each(?)) ORDER BY a.id DESC LIMIT 500`, meus).map(a => {
    const arquivos = all('SELECT id,mime FROM atestados WHERE aviso_id=?', a.id);
    return { ...a, meu: a.usuario_id === req.u.id, podeVer: a.usuario_id !== req.u.id && corrigiveis(req.u).some(p => p.id === a.usuario_id), quantos: arquivos.length, atestados: veAtestado(req.u, a.usuario_id) ? arquivos : [] };
  }));
});
app.post('/api/avisos', equipe, uploadAtestado, (req, res) => {
  const inicio = req.body?.inicio, fim = req.body?.fim || inicio;
  const erro = req.u.geral ? 'O login geral não envia aviso.' : periodoOk(inicio, fim) ? '' : 'Confira as datas.';
  if (erro) { for (const f of req.files ?? []) fs.unlinkSync(f.path); return falha(res, erro); }
  transacao(() => guardarAtestados(run('INSERT INTO avisos(usuario_id,inicio,fim,mensagem,dataHora) VALUES(?,?,?,?,?)', req.u.id, inicio, fim, texto(req.body.mensagem), new Date().toISOString()).lastInsertRowid, req.files ?? []));
  notificar(chefesDe(req.u), `${req.u.nome} enviou um aviso de saúde.`, 'saude');
  res.json({ ok: true });
});
const meuAviso = (req, res, next) => { req.aviso = get('SELECT * FROM avisos WHERE id=? AND usuario_id=?', Number(req.params.id), req.u.id); req.aviso ? next() : falha(res, 'Aviso não encontrado.', 404); };
app.post('/api/avisos/:id/atestado', equipe, meuAviso, uploadAtestado, (req, res) => {
  const fim = req.body?.fim || req.aviso.fim, erro = !req.files?.length ? 'Escolha a foto ou o PDF do atestado.' : periodoOk(req.aviso.inicio, fim) ? '' : 'Confira a data.';
  if (erro) { for (const f of req.files ?? []) fs.unlinkSync(f.path); return falha(res, erro); }
  // Volta para Pendente, para o gestor saber que chegou o atestado
  transacao(() => { guardarAtestados(req.aviso.id, req.files); run("UPDATE avisos SET fim=?, status='Pendente', visto_por=NULL WHERE id=?", fim, req.aviso.id); });
  notificar(chefesDe(req.u), `${req.u.nome} enviou um atestado.`, 'saude');
  res.json({ ok: true });
});
app.post('/api/avisos/:id/visto', so('empresa', 'supervisor'), (req, res) => {
  const a = get('SELECT * FROM avisos WHERE id=?', Number(req.params.id));
  if (!a || a.usuario_id === req.u.id || !corrigiveis(req.u).some(p => p.id === a.usuario_id)) return falha(res, 'Aviso não encontrado.', 404);
  run("UPDATE avisos SET status='Visto', visto_por=? WHERE id=?", req.u.id, a.id);
  notificar([a.usuario_id], 'Seu aviso de saúde foi visto.', 'saude');
  res.json({ ok: true });
});
app.get('/atestados/:id', (req, res) => {
  const a = get('SELECT t.*, a.usuario_id FROM atestados t JOIN avisos a ON a.id=t.aviso_id WHERE t.id=?', Number(req.params.id));
  if (!a || !veAtestado(req.u, a.usuario_id)) return falha(res, 'Não encontrado.', 404);
  res.sendFile(path.join(UP, a.arquivo), { cacheControl: false, headers: { 'Content-Type': a.mime, 'Cache-Control': 'private, no-store' } });
});

// Avisos ao gestor nos últimos 7 dias: ponto em dia de folga e falta em dia de trabalho
const diaLocal = d => { const x = new Date(d); return new Date(x - x.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const maisDias = (dia, n) => new Date(Date.parse(dia) + n * 864e5).toISOString().slice(0, 10);
app.get('/api/alertas', so('empresa', 'supervisor'), (req, res) => {
  const hoje = diaLocal(Date.now()), desde = maisDias(hoje, -7), pessoas = corrigiveis(req.u), lista = [];
  for (const p of pessoas) {
    const escalas = escalasDe(p.id);
    if (!escalas.length || !get('SELECT 1 FROM usuarios WHERE id=? AND ativo=1', p.id)) continue;
    // Não acusa falta em dias anteriores ao cadastro da primeira escala
    const cadastro = diaLocal(get('SELECT MIN(dataHora) d FROM escalas WHERE usuario_id=?', p.id).d);
    const excecoes = new Map(all('SELECT dia,estado FROM excecoes WHERE usuario_id=? AND dia>=?', p.id, desde).map(x => [x.dia, x.estado]));
    const avisos = all('SELECT inicio,fim FROM avisos WHERE usuario_id=? AND fim>=?', p.id, desde);
    // Conta pelo dia em que a jornada começou: quem entra à noite e sai de manhã não trabalhou na folga
    const inicios = new Map(jornadas(all('SELECT tipo,dataHora FROM pontos WHERE usuario_id=? AND anulado=0 AND dataHora>=? ORDER BY dataHora, id', p.id, maisDias(desde, -2))).map(j => [diaLocal(j.inicio), j.inicio]));
    for (let dia = desde; dia <= hoje; dia = maisDias(dia, 1)) {
      const estado = excecoes.get(dia) ?? pelaEscala(escalas, dia), saude = avisos.some(a => a.inicio <= dia && dia <= a.fim);
      if (estado === 'Folga' && inicios.has(dia)) lista.push({ tipo: 'folga', nome: p.nome, dia, hora: inicios.get(dia) });
      // O dia de hoje ainda pode ter entrada
      if (estado === 'Trabalho' && !inicios.has(dia) && dia < hoje && dia >= cadastro) lista.push({ tipo: 'falta', nome: p.nome, dia, saude });
    }
  }
  lista.sort((a, b) => b.dia.localeCompare(a.dia) || a.nome.localeCompare(b.nome, 'pt-BR'));
  res.json({ lista, saude: get("SELECT count(*) n FROM avisos WHERE status='Pendente' AND usuario_id<>? AND usuario_id IN (SELECT value FROM json_each(?))", req.u.id, JSON.stringify(pessoas.map(p => p.id))).n });
});

app.post('/api/materiais/:id/atender', so('empresa', 'supervisor'), (req, res) => {
  const m = registros('materiais', req.u).find(m => m.id === Number(req.params.id));
  if (!m) return falha(res, 'Não encontrado.', 404);
  run("UPDATE materiais SET status='Atendido' WHERE id=?", m.id);
  res.json({ ok: true });
});
app.post('/api/empresas', (req, res) => {
  if (!req.u.geral) return falha(res, 'Sem permissão.', 403);
  const empresa = texto(req.body?.empresa), nome = texto(req.body?.nome), login = texto(req.body?.login), senha = String(req.body?.senha ?? '');
  if (!empresa || !nome || !login) return falha(res, 'Preencha tudo.');
  if (senhaRuim(senha)) return falha(res, senhaRuim(senha));
  if (get('SELECT 1 FROM usuarios WHERE login=? COLLATE NOCASE', login)) return falha(res, 'Esse login já existe.');
  const id = run('INSERT INTO empresas(nome) VALUES(?)', empresa).lastInsertRowid;
  novoUsuario(id, nome, login, senha, 'empresa');
  res.json({ id: Number(id) });
});
// O login principal da empresa só é alterado pelo geral. Quem tem acesso total não mexe em si nem em outro com acesso total
const podeMexer = (eu, u) => (u.papel === 'empresa' ? !!eu.geral : !(eu.delegado && u.total));
app.get('/api/permissoes', so('empresa'), (req, res) => res.json({
  supervisores: all("SELECT id,nome,ativo,todos,total,atestados,folgas FROM usuarios WHERE empresa_id=? AND papel='supervisor' ORDER BY nome", req.u.empresa_id).map(u => ({ ...u, editavel: podeMexer(req.u, u),
    clientes: all('SELECT cliente_id id FROM acessos WHERE usuario_id=?', u.id).map(c => c.id), pessoas: all('SELECT usuario_id id FROM folgas_de WHERE supervisor_id=?', u.id).map(p => p.id) })),
  funcionarios: all("SELECT id,nome,cliente_id FROM usuarios WHERE empresa_id=? AND papel='funcionario' AND ativo=1 ORDER BY nome", req.u.empresa_id) }));
app.post('/api/permissoes/:id', so('empresa'), (req, res) => {
  const u = get("SELECT * FROM usuarios WHERE id=? AND empresa_id=? AND papel='supervisor'", Number(req.params.id), req.u.empresa_id);
  if (!u) return falha(res, 'Supervisor não encontrado.', 404);
  const { total, todos, atestados, folgas, clientes, pessoas } = req.body ?? {};
  if (!podeMexer(req.u, u) || (req.u.delegado && total)) return falha(res, 'Só o login principal da empresa mexe no acesso total.', 403);
  if (total) run('UPDATE usuarios SET total=1, atestados=? WHERE id=?', atestados ? 1 : 0, u.id);
  else {
    const meus = meusClientes(req.u).map(c => c.id), numeros = v => [...new Set((Array.isArray(v) ? v : []).map(Number))];
    const locais = todos ? meus : numeros(clientes).filter(i => meus.includes(i));
    if (!todos && !locais.length) return falha(res, 'Marque pelo menos um local.');
    if (!['locais', 'escolhidos', 'nenhum'].includes(folgas)) return falha(res, 'Escolha de quem o supervisor pode mudar as folgas.');
    const equipeLocais = all("SELECT id FROM usuarios WHERE empresa_id=? AND papel='funcionario' AND cliente_id IN (SELECT value FROM json_each(?))", req.u.empresa_id, JSON.stringify(locais)).map(p => p.id);
    const sel = folgas === 'escolhidos' ? numeros(pessoas).filter(i => equipeLocais.includes(i)) : [];
    if (folgas === 'escolhidos' && !sel.length) return falha(res, 'Marque pelo menos um funcionário.');
    transacao(() => {
      run('UPDATE usuarios SET total=0, atestados=0, todos=?, folgas=? WHERE id=?', todos ? 1 : 0, folgas, u.id);
      run('DELETE FROM acessos WHERE usuario_id=?', u.id); if (!todos) for (const c of locais) run('INSERT INTO acessos VALUES(?,?)', u.id, c);
      run('DELETE FROM folgas_de WHERE supervisor_id=?', u.id); for (const p of sel) run('INSERT INTO folgas_de VALUES(?,?)', u.id, p);
    });
  }
  res.json({ ok: true });
});
app.get('/api/usuarios', so('empresa'), (req, res) => {
  res.json(all('SELECT id,nome,login,papel,ativo,todos,total,cliente_id FROM usuarios WHERE empresa_id=? ORDER BY nome', req.u.empresa_id).map(u => ({ ...u, clientes: meusClientes({ ...u, empresa_id: req.u.empresa_id }), editavel: podeMexer(req.u, u) })));
});
app.post('/api/empresa', so('empresa'), (req, res) => {
  const nome = texto(req.body?.nome);
  if (!req.u.empresa_id || !nome) return falha(res, 'Informe o nome da empresa.');
  run('UPDATE empresas SET nome=? WHERE id=?', nome, req.u.empresa_id);
  res.json({ ok: true });
});
app.post('/api/usuarios/:id', so('empresa'), (req, res) => {
  const u = get('SELECT * FROM usuarios WHERE id=? AND empresa_id=?', Number(req.params.id), req.u.empresa_id);
  // O acesso principal da empresa só é alterado pelo login geral
  if (!u || !podeMexer(req.u, u)) return falha(res, 'Sem permissão para alterar este usuário.', 403);
  const { ativo, senha } = req.body ?? {};
  if (senha !== undefined) {
    if (senhaRuim(String(senha))) return falha(res, senhaRuim(String(senha)));
    run('UPDATE usuarios SET senha=? WHERE id=?', hash(String(senha)), u.id);
  } else if (typeof ativo === 'boolean') {
    run('UPDATE usuarios SET ativo=? WHERE id=?', ativo ? 1 : 0, u.id);
  }
  else return falha(res, 'Nada para alterar.');
  run('DELETE FROM sessoes WHERE usuario_id=?', u.id);
  res.json({ ok: true });
});
app.post('/api/clientes', so('empresa'), (req, res) => {
  const nome = texto(req.body?.nome);
  if (!nome || !req.u.empresa_id) return falha(res, 'Informe o nome.');
  run('INSERT INTO clientes(empresa_id,nome) VALUES(?,?)', req.u.empresa_id, nome);
  res.json({ ok: true });
});
app.post('/api/usuarios', so('empresa'), (req, res) => {
  const { papel, senha = '', todos, clientes = [] } = req.body ?? {};
  const nome = texto(req.body?.nome), login = texto(req.body?.login);
  const meus = meusClientes(req.u).map(c => c.id), sel = clientes.map(Number).filter(i => meus.includes(i));
  if (!req.u.empresa_id || !nome || !login || !['supervisor', 'funcionario', 'cliente'].includes(papel)) return falha(res, 'Preencha tudo.');
  if (senhaRuim(String(senha))) return falha(res, senhaRuim(String(senha)));
  if (papel !== 'supervisor' && sel.length !== 1) return falha(res, 'Marque exatamente um cliente.');
  if (get('SELECT 1 FROM usuarios WHERE login=? COLLATE NOCASE', login)) return falha(res, 'Esse login já existe.');
  const id = novoUsuario(req.u.empresa_id, nome, login, String(senha), papel, papel === 'supervisor' ? null : sel[0], papel === 'supervisor' && todos ? 1 : 0);
  if (papel === 'supervisor') for (const c of sel) run('INSERT INTO acessos VALUES(?,?)', id, c);
  res.json({ ok: true, id });
});

app.use((e, req, res, next) => falha(res, e.code === 'LIMIT_FILE_SIZE' ? 'Arquivo maior que 50 MB.' : 'Não foi possível enviar. Confira o tipo dos arquivos (até 5).'));
app.listen(3000, () => console.log('http://localhost:3000  '));

const path = require('path'), fs = require('fs'), crypto = require('crypto');
const express = require('express'), multer = require('multer');
const { DatabaseSync } = require('node:sqlite');
const fiscal = require('./fiscal');
const programa = { nome: 'Bate-Ponto', versao: require('./package.json').version };

const app = express();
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
CREATE TABLE IF NOT EXISTS ajustes(id INTEGER PRIMARY KEY, ponto_id INT, autor_id INT, acao TEXT, antes TEXT, depois TEXT, motivo TEXT, dataHora TEXT);
`);
for (const c of ['usuarios ADD ativo INT DEFAULT 1', 'materiais ADD dataHora TEXT', "materiais ADD status TEXT DEFAULT 'Pendente'", 'pontos ADD anulado INT DEFAULT 0',
  'pontos ADD manual INT DEFAULT 0', 'pontos ADD origem INT', 'pontos ADD nsr INT', 'pontos ADD hash TEXT',
  'usuarios ADD cpf TEXT', 'usuarios ADD admissao TEXT', 'usuarios ADD cargo TEXT', 'usuarios ADD horario TEXT', 'empresas ADD cnpj TEXT', 'empresas ADD endereco TEXT', 'empresas ADD cno TEXT']) try { db.exec('ALTER TABLE ' + c); } catch {}
// Portaria MTP 671/2021, art. 74 e Anexo IX: o que foi gravado não pode ser alterado nem apagado.
// "arp" é o armazenamento de registros de ponto, com NSR em sequência por empresa. Tipos: 2 empresa, 5 empregado, 7 marcação
db.exec(`
CREATE TABLE IF NOT EXISTS arp(id INTEGER PRIMARY KEY, empresa_id INT, nsr INT, tipo INT, dados TEXT, hash TEXT, gravado TEXT, UNIQUE(empresa_id, nsr));
CREATE TABLE IF NOT EXISTS sistema(id INTEGER PRIMARY KEY CHECK(id=1), ultimo INT, parado INT);
CREATE TABLE IF NOT EXISTS fabricante(id INTEGER PRIMARY KEY CHECK(id=1), doc TEXT, nome TEXT, email TEXT, inpi TEXT);
CREATE TRIGGER IF NOT EXISTS arp_fixo_u BEFORE UPDATE ON arp BEGIN SELECT RAISE(ABORT, 'registro permanente'); END;
CREATE TRIGGER IF NOT EXISTS arp_fixo_d BEFORE DELETE ON arp BEGIN SELECT RAISE(ABORT, 'registro permanente'); END;
CREATE TRIGGER IF NOT EXISTS pontos_fixo_u BEFORE UPDATE OF usuario_id,tipo,dataHora,lat,lng,precisao,manual,origem,nsr,hash ON pontos BEGIN SELECT RAISE(ABORT, 'registro permanente'); END;
CREATE TRIGGER IF NOT EXISTS pontos_fixo_d BEFORE DELETE ON pontos BEGIN SELECT RAISE(ABORT, 'registro permanente'); END;
`);
const all = (s, ...a) => db.prepare(s).all(...a);
const get = (s, ...a) => db.prepare(s).get(...a);
const run = (s, ...a) => db.prepare(s).run(...a);

const hash = (senha, sal = crypto.randomBytes(16).toString('hex')) => `${sal}:${crypto.scryptSync(senha, sal, 64).toString('hex')}`;
const confere = (senha, salvo) => crypto.timingSafeEqual(Buffer.from(hash(senha, salvo.split(':')[0])), Buffer.from(salvo));
const novoUsuario = (emp, nome, login, senha, papel, cli = null, todos = 0) =>
  run('INSERT INTO usuarios(empresa_id,nome,login,senha,papel,cliente_id,todos) VALUES(?,?,?,?,?,?,?)', emp, nome, login, hash(senha), papel, cli, todos).lastInsertRowid;

// Dados de teste (apenas com o banco vazio)
if (!get('SELECT 1 FROM empresas')) {
  const emp = run('INSERT INTO empresas(nome) VALUES(?)', 'Empresa Teste').lastInsertRowid;
  const a = run('INSERT INTO clientes(empresa_id,nome) VALUES(?,?)', emp, 'Condomínio A').lastInsertRowid;
  run('INSERT INTO clientes(empresa_id,nome) VALUES(?,?)', emp, 'Condomínio B');
  novoUsuario(emp, 'Administrador', 'admin', 'teste1234', 'empresa');
  const sup = novoUsuario(emp, 'Supervisor', 'supervisor', 'teste1234', 'supervisor');
  run('INSERT INTO acessos VALUES(?,?)', sup, a);
  novoUsuario(emp, 'Funcionário', 'funcionario', 'teste1234', 'funcionario', a);
  novoUsuario(emp, 'Síndico', 'cliente', 'teste1234', 'cliente', a);
}

if (!get("SELECT 1 FROM usuarios WHERE papel='geral'")) novoUsuario(null, 'Administrador geral', 'geral', 'teste1234', 'geral');

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
const falha = (res, msg, cod = 400) => res.status(cod).json({ erro: msg });
const texto = v => (typeof v === 'string' ? v.trim().slice(0, 500) : '');
const cookie = req => /(?:^|; )s=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1] ?? '';

const transacao = f => { db.exec('BEGIN'); try { const r = f(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
// Data e hora no formato do AFD (Anexo V): AAAA-MM-ddThh:mm:00-0300
const dh = iso => {
  const d = new Date(iso), o = -d.getTimezoneOffset(), p = n => String(n).padStart(2, '0');
  return `${new Date(d.getTime() + o * 6e4).toISOString().slice(0, 16)}:00${o < 0 ? '-' : '+'}${p(Math.floor(Math.abs(o) / 60))}${p(Math.abs(o) % 60)}`;
};
// Posições 1 a 73 do registro tipo 7 do AFD
const camposMarca = (nsr, d, gravado) => String(nsr).padStart(9, '0') + '7' + dh(d.marcacao) + (d.cpf ?? '').padStart(12, '0') + dh(gravado) + d.coletor + d.offline;
const sha = (campos, anterior) => crypto.createHash('sha256').update(campos + anterior, 'latin1').digest('hex');
// Chamar sempre dentro de transacao()
const gravarArp = (empresa, tipo, dados, gravado = new Date().toISOString()) => {
  const nsr = (get('SELECT MAX(nsr) n FROM arp WHERE empresa_id=?', empresa).n ?? 0) + 1;
  let hash = null;
  if (tipo === 7) {
    // SHA-256 dos campos 1 a 7 do registro tipo 7 mais o hash da marcação anterior
    const anterior = get('SELECT hash FROM arp WHERE empresa_id=? AND tipo=7 ORDER BY nsr DESC', empresa)?.hash ?? '';
    // O texto usado no hash fica guardado, para o AFD sair igual mesmo se o fuso do servidor mudar
    dados = { ...dados, campos: camposMarca(nsr, dados, gravado) };
    hash = sha(dados.campos, anterior);
  }
  run('INSERT INTO arp(empresa_id,nsr,tipo,dados,hash,gravado) VALUES(?,?,?,?,?,?)', empresa, nsr, tipo, JSON.stringify(dados), hash, gravado);
  return { nsr, hash };
};
// Inclusão, alteração ou exclusão de empregado (tipo 5). Só depois que o CPF foi informado
const gravarEmpregado = (empresa, id, resp, operacao) => {
  const u = get('SELECT nome,cpf,cargo,horario,admissao FROM usuarios WHERE id=?', id);
  if (!u.cpf) return;
  const jaTem = get("SELECT 1 FROM arp WHERE empresa_id=? AND tipo=5 AND json_extract(dados,'$.usuario_id')=?", empresa, id);
  gravarArp(empresa, 5, { operacao: jaTem ? operacao : 'I', usuario_id: id, ...u, responsavel: resp.id, cpfResp: resp.cpf ?? '' });
};
const digitos = (base, pesos) => { const r = [...base].reduce((s, c, i) => s + (c.charCodeAt(0) - 48) * pesos[i], 0) % 11; return r < 2 ? 0 : 11 - r; };
const limpa = v => texto(v).toUpperCase().replace(/[.\-/\s]/g, '');
const cpfOk = v => {
  if (!/^\d{11}$/.test(v) || /^(.)\1+$/.test(v)) return false;
  const a = digitos(v.slice(0, 9), [10, 9, 8, 7, 6, 5, 4, 3, 2]);
  return v.endsWith(`${a}${digitos(v.slice(0, 9) + a, [11, 10, 9, 8, 7, 6, 5, 4, 3, 2])}`);
};
// Aceita também o CNPJ com letras
const cnpjOk = v => {
  if (!/^[0-9A-Z]{12}\d{2}$/.test(v) || /^(.)\1+$/.test(v)) return false;
  const p = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2], a = digitos(v.slice(0, 12), p);
  return v.endsWith(`${a}${digitos(v.slice(0, 12) + a, [6, ...p])}`);
};

const tentativas = new Map();
app.post('/api/login', (req, res) => {
  // Conta por IP e login: o erro de uma pessoa não bloqueia as outras na mesma rede
  const chave = `${req.ip}|${texto(req.body?.login)}`;
  const t = tentativas.get(chave) ?? { n: 0, ate: Date.now() + 9e5 };
  if (Date.now() > t.ate) { t.n = 0; t.ate = Date.now() + 9e5; }
  if (t.n >= 10) return falha(res, 'Muitas tentativas. Espere 15 minutos.', 429);
  const u = get('SELECT * FROM usuarios WHERE login=?', texto(req.body?.login));
  if (!u || !confere(String(req.body?.senha ?? ''), u.senha) || !u.ativo) {
    t.n++; tentativas.set(chave, t);
    return falha(res, 'Login ou senha incorretos.', 401);
  }
  tentativas.delete(chave);
  const token = crypto.randomBytes(32).toString('hex');
  run('INSERT INTO sessoes VALUES(?,?,?)', token, u.id, Date.now() + 432e5);
  res.cookie('s', token, { httpOnly: true, sameSite: 'strict', secure: req.secure, maxAge: 432e5 }).json({ ok: true });
});

app.use(['/api', '/anexos'], (req, res, next) => {
  req.u = get('SELECT u.* FROM sessoes s JOIN usuarios u ON u.id=s.usuario_id WHERE s.token=? AND s.expira>? AND u.ativo=1', cookie(req), Date.now());
  // O login geral atua como a empresa escolhida
  if (req.u?.papel === 'geral') req.u = { ...req.u, papel: 'empresa', geral: true, empresa_id: Number(/(?:^|; )emp=(\d+)/.exec(req.headers.cookie)?.[1]) || 0 };
  req.u ? next() : falha(res, 'Entre novamente.', 401);
});
app.post('/api/sair', (req, res) => { run('DELETE FROM sessoes WHERE token=?', cookie(req)); res.clearCookie('s').json({ ok: true }); });

// Clientes que o usuário pode ver
const meusClientes = u => {
  if (u.papel === 'empresa' || (u.papel === 'supervisor' && u.todos)) return all('SELECT id,nome FROM clientes WHERE empresa_id=?', u.empresa_id);
  if (u.papel === 'supervisor') return all('SELECT c.id,c.nome FROM acessos a JOIN clientes c ON c.id=a.cliente_id WHERE a.usuario_id=?', u.id);
  return all('SELECT id,nome FROM clientes WHERE id=?', u.cliente_id);
};
const ids = u => JSON.stringify(meusClientes(u).map(c => c.id));
const so = (...papeis) => (req, res, next) => (papeis.includes(req.u.papel) ? next() : falha(res, 'Sem permissão.', 403));
const equipe = so('empresa', 'supervisor', 'funcionario');

app.get('/api/eu', (req, res) => res.json({ nome: req.u.nome, papel: req.u.papel, geral: !!req.u.geral, empresa: req.u.empresa_id, agora: Date.now(), proximo: sugestao(req.u.id), dadosEmpresa: get('SELECT nome,cnpj,cno,endereco FROM empresas WHERE id=?', req.u.empresa_id) ?? null, fabricante: req.u.geral ? { ...get('SELECT doc,nome,email,inpi FROM fabricante'), cpf: req.u.cpf } : null, empresas: req.u.geral ? all('SELECT id,nome FROM empresas ORDER BY nome') : [], clientes: meusClientes(req.u) }));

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
  if (u.papel === 'empresa') return all(base + " AND papel<>'cliente' ORDER BY nome", u.empresa_id);
  if (u.papel !== 'supervisor') return [];
  return all(base + " AND papel='funcionario' AND cliente_id IN (SELECT value FROM json_each(?)) ORDER BY nome", u.empresa_id, ids(u));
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
// Só sugere o próximo tipo. Nenhuma marcação é recusada (art. 74); o que ficar fora de ordem aparece como "Conferir"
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
  const r = transacao(() => {
    // Coletor 02 = navegador; offline 0 = marcação on-line
    const reg = gravarArp(req.u.empresa_id, 7, { usuario_id: req.u.id, cpf: req.u.cpf ?? '', marcacao: agora, coletor: '02', offline: '0', tipo, lat: local[0], lng: local[1], precisao: local[2] }, agora);
    run('INSERT INTO pontos(usuario_id,tipo,dataHora,lat,lng,precisao,nsr,hash) VALUES(?,?,?,?,?,?,?,?)', req.u.id, tipo, agora, ...local, reg.nsr, reg.hash);
    return reg;
  });
  res.json({ ok: true, nsr: r.nsr, dataHora: agora, proximo: sugestao(req.u.id) });
});

// Correções (art. 82): a marcação original nunca muda. Ela é desconsiderada e, se preciso, outra é incluída, com autor e motivo em "ajustes"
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

// Tempo entre 22h e 5h, no fuso do servidor
const noturno = (ini, fim) => {
  let total = 0;
  const d = new Date(ini);
  for (let i = -1; ; i++) {
    const a = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, 22).getTime(), b = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i + 1, 5).getTime();
    if (a >= fim) return total;
    total += Math.max(0, Math.min(fim, b) - Math.max(ini, a));
  }
};
// Junta os registros de uma pessoa (em ordem) em jornadas, da Entrada até a Saída
const jornadas = pontos => {
  const lista = []; let j = null;
  const fechar = situacao => { lista.push({ inicio: j.inicio, fim: j.fim, trabalhado: j.trabalhado, noturno: j.noturno, pausa: j.pausa, marcas: j.marcas, situacao: j.erro ? 'Conferir' : situacao }); j = null; };
  for (const p of pontos) {
    const t = Date.parse(p.dataHora);
    if (p.tipo === 'Entrada' && j) { j.erro = true; fechar(); }
    if (!j) j = { inicio: p.dataHora, fim: null, trabalhado: 0, noturno: 0, pausa: 0, tipo: '', desde: t, marcas: [] };
    j.marcas.push(p);
    if (!proximos[j.tipo].includes(p.tipo)) j.erro = true;
    if (['Entrada', 'Retorno'].includes(j.tipo)) { j.trabalhado += t - j.desde; j.noturno += noturno(j.desde, t); }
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
const totalizar = (js, campo = 'trabalhado') => js.filter(j => j.situacao === 'Completa').reduce((s, j) => s + j[campo], 0);
const noPeriodo = (js, de, ate) => js.filter(j => Date.parse(j.inicio) >= de && Date.parse(j.inicio) < ate);

// Espelho de ponto de uma pessoa (art. 84)
app.get('/api/espelho/:id', equipe, (req, res) => {
  const { de, ate } = periodo(req), id = Number(req.params.id);
  if (!de) return falha(res, 'Período inválido.');
  if (!visiveis(req.u).some(p => p.id === id)) return falha(res, 'Sem permissão para ver este ponto.', 403);
  const pontos = all(`SELECT p.id,p.tipo,p.dataHora,p.anulado,p.manual,p.nsr,p.hash,COALESCE(p.lat,o.lat) lat,COALESCE(p.lng,o.lng) lng,COALESCE(p.precisao,o.precisao) precisao,
    p.lat IS NULL AND o.lat IS NOT NULL gpsOriginal FROM pontos p LEFT JOIN pontos o ON o.id=p.origem WHERE p.usuario_id=? AND p.dataHora>=? AND p.dataHora<? ORDER BY p.dataHora, p.id`, id, iso(de - 1728e5), iso(ate + 1728e5));
  const ajustes = new Map();
  for (const a of all('SELECT a.*, us.nome autor FROM ajustes a JOIN usuarios us ON us.id=a.autor_id WHERE a.ponto_id IN (SELECT value FROM json_each(?)) ORDER BY a.id', JSON.stringify(pontos.map(p => p.id))))
    ajustes.set(a.ponto_id, [...(ajustes.get(a.ponto_id) ?? []), { acao: a.acao, autor: a.autor, dataHora: a.dataHora, motivo: a.motivo, antes: JSON.parse(a.antes) }]);
  for (const p of pontos) p.ajustes = ajustes.get(p.id) ?? [];
  const js = noPeriodo(jornadas(pontos.filter(p => !p.anulado)), de, ate);
  const pessoa = get('SELECT nome,cpf,cargo,admissao,horario FROM usuarios WHERE id=?', id);
  res.json({
    empresa: get('SELECT nome,cnpj,cno,endereco FROM empresas WHERE id=?', req.u.empresa_id),
    pessoa, jornadaContratual: fiscal.horarioOk(pessoa.horario) ? fiscal.duracaoContratual(fiscal.horas(pessoa.horario)) * 6e4 : null,
    corrigivel: corrigiveis(req.u).some(p => p.id === id), jornadas: js, total: totalizar(js), noturno: totalizar(js, 'noturno'),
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
    return { nome: pessoas.get(id), jornadas: js.map(({ marcas, ...j }) => j), total: totalizar(js), noturno: totalizar(js, 'noturno') };
  }).filter(p => p.jornadas.length).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')));
});

app.post('/api/materiais', equipe, (req, res) => {
  if (req.u.geral) return falha(res, 'O login geral não pede material.', 403);
  const item = texto(req.body?.item), qtd = Number(req.body?.quantidade);
  if (!item || !Number.isSafeInteger(qtd) || qtd < 1) return falha(res, 'Informe o item e uma quantidade maior que zero.');
  run('INSERT INTO materiais(usuario_id,item,quantidade,observacao,dataHora) VALUES(?,?,?,?,?)', req.u.id, item, qtd, texto(req.body?.observacao), new Date().toISOString());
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

app.post('/api/materiais/:id/atender', so('empresa', 'supervisor'), (req, res) => {
  const m = registros('materiais', req.u).find(m => m.id === Number(req.params.id));
  if (!m) return falha(res, 'Não encontrado.', 404);
  run("UPDATE materiais SET status='Atendido' WHERE id=?", m.id);
  res.json({ ok: true });
});
app.post('/api/empresas', (req, res) => {
  if (!req.u.geral) return falha(res, 'Sem permissão.', 403);
  const empresa = texto(req.body?.empresa), nome = texto(req.body?.nome), login = texto(req.body?.login), senha = String(req.body?.senha ?? '');
  if (!empresa || !nome || !login || senha.length < 8) return falha(res, 'Preencha tudo. A senha precisa de 8 caracteres.');
  if (get('SELECT 1 FROM usuarios WHERE login=?', login)) return falha(res, 'Esse login já existe.');
  const id = run('INSERT INTO empresas(nome) VALUES(?)', empresa).lastInsertRowid;
  novoUsuario(id, nome, login, senha, 'empresa');
  res.json({ id: Number(id) });
});
app.get('/api/usuarios', so('empresa'), (req, res) => {
  res.json(all('SELECT id,nome,login,papel,ativo,todos,cliente_id,cpf,admissao,cargo,horario FROM usuarios WHERE empresa_id=? ORDER BY nome', req.u.empresa_id).map(u => ({ ...u, clientes: meusClientes({ ...u, empresa_id: req.u.empresa_id }) })));
});
// Quem desenvolve o sistema: exigido no AFD e no AEJ. Só o login geral altera
app.post('/api/fabricante', (req, res) => {
  if (!req.u.geral) return falha(res, 'Sem permissão.', 403);
  const doc = limpa(req.body?.doc), nome = texto(req.body?.nome), email = texto(req.body?.email), inpi = texto(req.body?.inpi), cpf = limpa(req.body?.cpf);
  if (!cnpjOk(doc) && !cpfOk(doc)) return falha(res, 'Confira o CNPJ (ou CPF) do desenvolvedor: o número não é válido.');
  if (!nome || !/^\S+@\S+\.\S+$/.test(email) || email.length > 50) return falha(res, 'Informe o nome e um e-mail de até 50 caracteres.');
  if (inpi && (!fiscal.soDigitos(inpi) || fiscal.soDigitos(inpi).length > 17)) return falha(res, 'Confira o número de registro no INPI.');
  if (cpf && !cpfOk(cpf)) return falha(res, 'Confira o CPF do administrador geral: o número não é válido.');
  transacao(() => {
    run('INSERT INTO fabricante VALUES(1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET doc=excluded.doc, nome=excluded.nome, email=excluded.email, inpi=excluded.inpi', doc, nome, email, inpi);
    run('UPDATE usuarios SET cpf=? WHERE id=?', cpf || null, req.u.id);
  });
  res.json({ ok: true });
});

// Arquivos para a fiscalização. Datas no formato AAAA-MM-DD, no fuso do servidor
const dadosFiscais = req => {
  const dia = v => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v ?? ''); return m ? new Date(m[1], m[2] - 1, m[3]) : new Date(NaN); };
  const de = dia(req.query.de), ate = dia(req.query.ate), emp = req.u.empresa_id;
  if (!emp || !(ate >= de) || ate - de > 6 * 366 * 864e5) return null;
  const fim = new Date(ate.getFullYear(), ate.getMonth(), ate.getDate() + 1), pend = [];
  const empresa = get('SELECT nome,cnpj,cno,endereco FROM empresas WHERE id=?', emp), fabricante = get('SELECT * FROM fabricante') ?? {};
  if (!empresa.cnpj) pend.push('Falta o CNPJ da empresa (aba Cadastros).');
  if (!fabricante.doc) pend.push('Faltam os dados do desenvolvedor do sistema (login geral, aba Cadastros).');
  if (!fabricante.inpi) pend.push('Falta o número de registro do programa no INPI (login geral, aba Cadastros).');

  // Confere a cadeia de hash inteira da empresa, não só a do período
  let anterior = '', quebrados = 0;
  const tudo = all('SELECT nsr,tipo,dados,hash,gravado FROM arp WHERE empresa_id=? ORDER BY nsr', emp).map(r => ({ ...r, dados: JSON.parse(r.dados) }));
  tudo.forEach((r, i) => {
    if (r.nsr !== i + 1) quebrados++;
    if (r.tipo !== 7) return;
    r.dados.campos ??= camposMarca(r.nsr, r.dados, r.gravado);
    if (sha(r.dados.campos, anterior) !== r.hash) quebrados++;
    anterior = r.hash;
  });
  if (quebrados) pend.push(`ATENÇÃO: ${quebrados} registro(s) não conferem com o código de integridade. O banco pode ter sido alterado por fora.`);
  const registros = tudo.filter(r => r.gravado >= de.toISOString() && r.gravado < fim.toISOString()).map(r => ({
    ...r, dhGravado: dh(r.gravado), cpfResp: [2, 5].includes(r.tipo) ? r.dados.cpfResp || get('SELECT cpf FROM usuarios WHERE id=?', r.dados.responsavel)?.cpf || '' : '' }));
  const semCpf = registros.filter(r => r.tipo === 7 && !r.dados.cpf).length, semResp = registros.filter(r => [2, 5].includes(r.tipo) && !r.cpfResp).length;
  if (semCpf) pend.push(`${semCpf} marcação(ões) foram gravadas antes de o CPF da pessoa ser informado e vão sem CPF no AFD.`);
  if (semResp) pend.push(`${semResp} alteração(ões) de cadastro estão sem o CPF de quem fez. Informe o CPF do responsável.`);

  const pessoas = [];
  let conferir = 0, semNsr = 0;
  for (const u of all("SELECT id,nome,cpf,horario FROM usuarios WHERE empresa_id=? AND papel<>'cliente' ORDER BY nome", emp)) {
    const pontos = all(`SELECT p.*, (SELECT motivo FROM ajustes a WHERE a.ponto_id=p.id ORDER BY a.id DESC LIMIT 1) motivo FROM pontos p
      WHERE usuario_id=? AND dataHora>=? AND dataHora<? ORDER BY dataHora, id`, u.id, iso(de - 1728e5), iso(fim.getTime() + 1728e5)).map(p => ({ ...p, dh: dh(p.dataHora) }));
    const js = noPeriodo(jornadas(pontos.filter(p => !p.anulado)), de, fim);
    const fora = pontos.filter(p => p.anulado && p.dataHora >= de.toISOString() && p.dataHora < fim.toISOString());
    if (!js.length && !fora.length) continue;
    conferir += js.filter(j => j.situacao === 'Conferir').length;
    semNsr += [...js.flatMap(j => j.marcas), ...fora].filter(p => !p.nsr && !p.manual).length;
    if (!fiscal.horarioOk(u.horario)) pend.push(`${u.nome}: falta o horário contratual (aba Cadastros).`);
    if (!u.cpf) { pend.push(`${u.nome}: falta o CPF. Esta pessoa NÃO entra no AEJ.`); continue; }
    pessoas.push({ ...u, jornadas: js, desconsideradas: fora });
  }
  if (conferir) pend.push(`${conferir} jornada(s) marcadas como "Conferir": corrija na aba Ponto antes de entregar o AEJ.`);
  if (semNsr) pend.push(`${semNsr} marcação(ões) são de antes da numeração (NSR): entram no AEJ como outra fonte e não aparecem no AFD.`);
  return { pend, dados: { empresa, fabricante, programa, de: req.query.de, ate: req.query.ate, gerado: dh(new Date().toISOString()), registros, pessoas } };
};
app.get('/api/fiscal/:arquivo', so('empresa'), (req, res) => {
  const f = dadosFiscais(req), tipo = req.params.arquivo;
  if (!f) return falha(res, 'Confira as datas do período.');
  if (tipo === 'pendencias') return res.json({
    pendencias: f.pend, registros: f.dados.registros.length,
    eventos: f.dados.registros.filter(r => [4, 6].includes(r.tipo)).reverse().slice(0, 200).map(r => ({ tipo: r.tipo, nsr: r.nsr, gravado: r.gravado, evento: r.dados.evento, desde: r.dados.desde, antes: r.dados.antes, depois: r.dados.depois })),
    pessoas: f.dados.pessoas.length });
  if (!['afd', 'aej'].includes(tipo)) return falha(res, 'Não encontrado.', 404);
  const { empresa, fabricante } = f.dados, doc = empresa.cnpj ?? '';
  const nome = tipo === 'afd' ? `AFD${fiscal.soDigitos(fabricante.inpi)}${doc}REP_P` : `AEJ${doc}_${req.query.de}_${req.query.ate}`;
  res.set({ 'Content-Type': 'text/plain; charset=iso-8859-1', 'Content-Disposition': `attachment; filename="${f.pend.length ? 'RASCUNHO-' : ''}${nome}.txt"` });
  res.end(fiscal[tipo](f.dados));
});

// Dados exigidos no espelho de ponto
app.post('/api/empresa', so('empresa'), (req, res) => {
  const nome = texto(req.body?.nome), cnpj = limpa(req.body?.cnpj), cno = limpa(req.body?.cno), endereco = texto(req.body?.endereco);
  if (cno && !/^(\d{12}|\d{14})$/.test(cno)) return falha(res, 'Confira o CNO (12 números) ou o CAEPF (14 números).');
  if (!req.u.empresa_id || !nome) return falha(res, 'Informe o nome da empresa.');
  if (!cnpjOk(cnpj) && !cpfOk(cnpj)) return falha(res, 'Confira o CNPJ (ou CPF) da empresa: o número não é válido.');
  transacao(() => {
    run('UPDATE empresas SET nome=?, cnpj=?, cno=?, endereco=? WHERE id=?', nome, cnpj, cno, endereco, req.u.empresa_id);
    gravarArp(req.u.empresa_id, 2, { nome, cnpj, cno, endereco, responsavel: req.u.id, cpfResp: req.u.cpf ?? '' });
  });
  res.json({ ok: true });
});
app.post('/api/usuarios/:id/dados', so('empresa'), (req, res) => {
  const u = get("SELECT id,nome FROM usuarios WHERE id=? AND empresa_id=? AND papel<>'cliente'", Number(req.params.id), req.u.empresa_id);
  if (!u) return falha(res, 'Usuário não encontrado.', 404);
  const cpf = limpa(req.body?.cpf), cargo = texto(req.body?.cargo), horario = texto(req.body?.horario), admissao = texto(req.body?.admissao);
  if (!cpfOk(cpf)) return falha(res, 'Confira o CPF: o número não é válido.');
  if (horario && !fiscal.horarioOk(horario)) return falha(res, 'Preencha o horário contratual com entrada e saída, ou também com a saída e o retorno do almoço.');
  if (admissao && !/^\d{4}-\d{2}-\d{2}$/.test(admissao)) return falha(res, 'Confira a data de admissão.');
  if (get('SELECT 1 FROM usuarios WHERE empresa_id=? AND cpf=? AND id<>?', req.u.empresa_id, cpf, u.id)) return falha(res, 'Este CPF já está em outro usuário.');
  transacao(() => {
    run('UPDATE usuarios SET cpf=?, cargo=?, horario=?, admissao=? WHERE id=?', cpf, cargo, horario, admissao, u.id);
    gravarEmpregado(req.u.empresa_id, u.id, req.u, 'A');
  });
  res.json({ ok: true });
});
app.post('/api/usuarios/:id', so('empresa'), (req, res) => {
  const u = get('SELECT * FROM usuarios WHERE id=? AND empresa_id=?', Number(req.params.id), req.u.empresa_id);
  // O acesso principal da empresa só é alterado pelo login geral
  if (!u || (u.papel === 'empresa' && !req.u.geral)) return falha(res, 'Sem permissão para alterar este usuário.', 403);
  const { ativo, senha } = req.body ?? {};
  if (senha !== undefined) {
    if (String(senha).length < 8) return falha(res, 'A senha precisa de 8 caracteres.');
    run('UPDATE usuarios SET senha=? WHERE id=?', hash(String(senha)), u.id);
  } else if (typeof ativo === 'boolean') {
    if (ativo !== !!u.ativo) transacao(() => {
      run('UPDATE usuarios SET ativo=? WHERE id=?', ativo ? 1 : 0, u.id);
      if (u.papel !== 'cliente') gravarEmpregado(req.u.empresa_id, u.id, req.u, ativo ? 'I' : 'E');
    });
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
  if (!req.u.empresa_id || !nome || !login || String(senha).length < 8 || !['supervisor', 'funcionario', 'cliente'].includes(papel)) return falha(res, 'Preencha tudo. A senha precisa de 8 caracteres.');
  if (papel !== 'supervisor' && sel.length !== 1) return falha(res, 'Marque exatamente um cliente.');
  if (get('SELECT 1 FROM usuarios WHERE login=?', login)) return falha(res, 'Esse login já existe.');
  const id = novoUsuario(req.u.empresa_id, nome, login, String(senha), papel, papel === 'supervisor' ? null : sel[0], papel === 'supervisor' && todos ? 1 : 0);
  if (papel === 'supervisor') for (const c of sel) run('INSERT INTO acessos VALUES(?,?)', id, c);
  res.json({ ok: true });
});

app.use((e, req, res, next) => falha(res, e.code === 'LIMIT_FILE_SIZE' ? 'Arquivo maior que 50 MB.' : 'Não foi possível enviar. Confira os arquivos (até 5 fotos ou vídeos).'));
// Disponibilidade e relógio (Anexo IX, itens 6.2 e 6.4). Grava em cada empresa que já usa o registro de ponto
const gravarTodas = (tipo, dados) => transacao(() => { for (const e of all('SELECT DISTINCT empresa_id id FROM arp')) gravarArp(e.id, tipo, dados); });
const batimento = parado => run('INSERT INTO sistema VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET ultimo=excluded.ultimo, parado=excluded.parado', Date.now(), parado);
const vigiar = () => {
  const antes = get('SELECT * FROM sistema');
  // 08 = indisponível, 07 = disponível. Se parou sem aviso, a queda é gravada agora, com o último sinal em "desde"
  if (antes && !antes.parado) gravarTodas(6, { evento: '08', desde: iso(antes.ultimo) });
  gravarTodas(6, { evento: '07' });
  batimento(0);
  const parar = () => { try { gravarTodas(6, { evento: '08', desde: iso(Date.now()) }); batimento(1); } finally { process.exit(0); } };
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(s, parar);
  // Compara o relógio do computador com um contador que não muda quando a hora é acertada
  let hora = Date.now(), contador = performance.now(), voltas = 0;
  setInterval(() => {
    const h = Date.now(), c = performance.now(), esperada = hora + (c - contador);
    try {
      if (Math.abs(h - esperada) >= 2000) gravarTodas(4, { antes: iso(esperada), depois: iso(h), dhAntes: dh(iso(esperada)), dhDepois: dh(iso(h)) });
      if (++voltas % 6 === 0) batimento(0);
    } catch (e) { console.error('Falha ao gravar evento do sistema:', e.message); }
    hora = h; contador = c;
  }, 5000);
};
app.listen(3000, e => { if (e) throw e; vigiar(); console.log('http://localhost:3000  (geral ou admin / teste1234)'); });

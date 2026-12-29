// Arquivos para a fiscalização, conforme os leiautes publicados no portal gov.br: AFD versão 004 e AEJ versão 002.
// Aqui só se monta o texto. A assinatura (CAdES, em arquivo .p7s separado) exige certificado ICP-Brasil e é feita fora do sistema.
const FIM = '\r\n';
const ASSINATURA = 'ASSINATURA_DIGITAL_EM_ARQUIVO_P7S'.padEnd(100);

// ISO 8859-1, sem quebras de linha nem o delimitador do AEJ
const limpo = v => String(v ?? '').normalize('NFC').replace(/[\x00-\x1f\x7f-\x9f|]/g, ' ').replace(/[^\x00-\xff]/g, '?').trim();
const campo = (v, n) => limpo(v).slice(0, n).padEnd(n);
const zeros = (v, n) => String(v).padStart(n, '0');
const tipoDoc = d => (d ? (d.length === 11 ? '2' : '1') : ' ');
const soDigitos = v => String(v ?? '').replace(/\D/g, '');

// CRC-16/KERMIT (CCITT-TRUE): "123456789" gera 2189
function crc16(texto) {
  let c = 0;
  for (const b of Buffer.from(texto, 'latin1')) { c ^= b; for (let i = 0; i < 8; i++) c = c & 1 ? (c >> 1) ^ 0x8408 : c >> 1; }
  return c.toString(16).toUpperCase().padStart(4, '0');
}
const comCrc = l => l + crc16(l);

// registros: linhas do ARP em ordem de NSR, já com cpfResp, dhGravado e, nas marcações, "campos" (posições 1 a 73)
function afd({ empresa, fabricante, de, ate, gerado, registros }) {
  const n = { 2: 0, 4: 0, 5: 0, 6: 0, 7: 0 };
  const linhas = registros.map(r => {
    const d = r.dados, inicio = zeros(r.nsr, 9) + r.tipo;
    n[r.tipo]++;
    if (r.tipo === 7) return d.campos + r.hash;
    if (r.tipo === 2) return comCrc(inicio + r.dhGravado + campo(r.cpfResp, 14) + tipoDoc(d.cnpj) + campo(d.cnpj, 14) + campo(d.cno, 14) + campo(d.nome, 150) + campo(d.endereco, 100));
    if (r.tipo === 4) return comCrc(inicio + d.dhAntes + d.dhDepois + campo(r.cpfResp, 11));
    if (r.tipo === 6) return inicio + r.dhGravado + d.evento;
    return comCrc(inicio + r.dhGravado + d.operacao + zeros(d.cpf, 12) + campo(d.nome, 52) + ' '.repeat(4) + campo(r.cpfResp, 11));
  });
  const cabecalho = comCrc('0000000001' + tipoDoc(empresa.cnpj) + campo(empresa.cnpj, 14) + campo(empresa.cno, 14) + campo(empresa.nome, 150) + campo(soDigitos(fabricante.inpi), 17)
    + de + ate + gerado + '004' + tipoDoc(fabricante.doc) + campo(fabricante.doc, 14) + ' '.repeat(30));
  const trailer = '999999999' + [n[2], 0, n[4], n[5], n[6], n[7]].map(q => zeros(q, 9)).join('') + '9';
  return Buffer.from([cabecalho, ...linhas, trailer, ASSINATURA].join(FIM) + FIM, 'latin1');
}

const horas = h => (String(h ?? '').match(/\b([01]?\d|2[0-3]):[0-5]\d\b/g) ?? []).map(x => x.padStart(5, '0'));
const horarioOk = h => [2, 4].includes(horas(h).length);
// Minutos da jornada contratual. Entre 22h e 5h, cada 52min30s valem uma hora
function duracaoContratual(hs) {
  const min = hs.map(h => Number(h.slice(0, 2)) * 60 + Number(h.slice(3)));
  let total = 0, antes = min[0];
  for (let i = 1; i < min.length; i++) { while (min[i] < antes) min[i] += 1440; antes = min[i]; }
  for (let i = 0; i < min.length; i += 2) for (let m = min[i]; m < min[i + 1]; m++) total += m % 1440 >= 1320 || m % 1440 < 300 ? 8 / 7 : 1;
  return Math.round(total);
}

// pessoas: [{ cpf, nome, horario, jornadas, desconsideradas }]; cada marca com { dh, tipo, nsr, manual, motivo }
function aej({ empresa, fabricante, programa, de, ate, gerado, pessoas }) {
  const n = {}, linhas = [];
  const reg = (tipo, ...campos) => { n[tipo] = (n[tipo] ?? 0) + 1; linhas.push([tipo, ...campos].map(limpo).join('|')); };
  // CAEPF tem 14 dígitos e CNO tem 12
  const cno = empresa.cno ?? '';
  reg('01', tipoDoc(empresa.cnpj), empresa.cnpj, cno.length === 14 ? cno : '', cno.length === 12 ? cno : '', limpo(empresa.nome).slice(0, 150), de, ate, gerado, '002');
  reg('02', 1, 3, soDigitos(fabricante.inpi));
  pessoas.forEach((p, i) => reg('03', i + 1, p.cpf, limpo(p.nome).slice(0, 150)));
  const codigos = new Map();
  for (const p of pessoas) {
    if (!horarioOk(p.horario)) continue;
    const hs = horas(p.horario), chave = hs.join();
    if (codigos.has(chave)) continue;
    codigos.set(chave, 'H' + zeros(codigos.size + 1, 3));
    reg('04', codigos.get(chave), duracaoContratual(hs), ...[0, 1, 2, 3].map(k => (hs[k] ?? '').replace(':', '')));
  }
  pessoas.forEach((p, i) => {
    const cod = codigos.get(horas(p.horario).join()) ?? '', marcas = [];
    // Fonte: O = original do REP, I = incluída pelo gestor, T = anterior à numeração (sem NSR)
    const fonte = m => (m.manual ? 'I' : m.nsr ? 'O' : 'T');
    for (const j of p.jornadas) {
      let seq = 0;
      for (const m of j.marcas) {
        const entrada = m.tipo === 'Entrada' || m.tipo === 'Retorno';
        if (entrada || !seq) seq++;
        marcas.push([m, entrada ? 'E' : 'S', seq, entrada && seq === 1 ? cod : '']);
      }
    }
    for (const m of p.desconsideradas) marcas.push([m, 'D', '', '']);
    marcas.sort((a, b) => a[0].dataHora.localeCompare(b[0].dataHora));
    for (const [m, tp, seq, c] of marcas) reg('05', i + 1, m.dh, fonte(m) === 'O' ? 1 : '', tp, seq, fonte(m), c, tp === 'D' || m.manual ? limpo(m.motivo).slice(0, 150) : '');
  });
  reg('08', programa.nome, programa.versao, tipoDoc(fabricante.doc), fabricante.doc, limpo(fabricante.nome).slice(0, 150), fabricante.email);
  linhas.push(['99', ...['01', '02', '03', '04', '05', '06', '07', '08'].map(t => n[t] ?? 0)].join('|'), ASSINATURA);
  return Buffer.from(linhas.join(FIM) + FIM, 'latin1');
}

module.exports = { afd, aej, crc16, horarioOk, horas, duracaoContratual, soDigitos };

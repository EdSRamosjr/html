document.addEventListener('DOMContentLoaded', () => {
    showTab(document.querySelector('.tab.active'));
});

function showTab(tab) {
    const tabs = document.querySelectorAll('.tab');
    const contents = document.querySelectorAll('.tab-content');
    tabs.forEach(t => t.classList.remove('active'));
    contents.forEach(c => c.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById(tab.getAttribute('onclick').split('(')[1].replace(')', '')).classList.add('active');
}

function registraPonto() {
    const tipo = document.getElementById('tipo-ponto').value;
    const dataHora = new Date().toLocaleString();
    const pontoHistory = document.getElementById('ponto-history');
    const pontos = JSON.parse(localStorage.getItem('pontos')) || [];
    pontos.push({ tipo, dataHora });
    localStorage.setItem('pontos', JSON.stringify(pontos));
    pontoHistory.innerHTML = pontos.map(p => `<p>${p.tipo} - ${p.dataHora}</p>`).join('');
}

function solicitaMaterial() {
    const item = document.getElementById('item').value;
    const quantidade = document.getElementById('quantidade').value;
    const observacao = document.getElementById('observacao').value;
    const materialHistory = document.getElementById('material-history');
    const materiais = JSON.parse(localStorage.getItem('materiais')) || [];
    materiais.push({ item, quantidade, observacao });
    localStorage.setItem('materiais', JSON.stringify(materiais));
    materialHistory.innerHTML = materiais.map(m => `<p>${m.item} - ${m.quantidade} - ${m.observacao}</p>`).join('');
}

function registraOcorrencia() {
    const descricao = document.getElementById('descricao').value;
    const urgencia = document.getElementById('urgencia').value;
    const ocorrenciaHistory = document.getElementById('ocorrencia-history');
    const ocorrencias = JSON.parse(localStorage.getItem('ocorrencias')) || [];
    ocorrencias.push({ descricao, urgencia, status: 'Pendente' });
    localStorage.setItem('ocorrencias', JSON.stringify(ocorrencias));
    ocorrenciaHistory.innerHTML = ocorrencias.map(o => `<p>${o.descricao} - ${o.urgencia} - Status: ${o.status}</p>`).join('');
}

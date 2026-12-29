const express = require('express');
const bodyParser = require('body-parser');
const app = express();
const port = 3000;

app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

app.get('/pontos', (req, res) => {
    const pontos = JSON.parse(localStorage.getItem('pontos')) || [];
    res.json(pontos);
});

app.get('/materiais', (req, res) => {
    const materiais = JSON.parse(localStorage.getItem('materiais')) || [];
    res.json(materiais);
});

app.get('/ocorrencias', (req, res) => {
    const ocorrencias = JSON.parse(localStorage.getItem('ocorrencias')) || [];
    res.json(ocorrencias);
});

app.post('/ponto', (req, res) => {
    const { tipo, dataHora } = req.body;
    const pontos = JSON.parse(localStorage.getItem('pontos')) || [];
    pontos.push({ tipo, dataHora });
    localStorage.setItem('pontos', JSON.stringify(pontos));
    res.json({ message: 'Ponto registrado com sucesso!' });
});

app.post('/material', (req, res) => {
    const { item, quantidade, observacao } = req.body;
    const materiais = JSON.parse(localStorage.getItem('materiais')) || [];
    materiais.push({ item, quantidade, observacao });
    localStorage.setItem('materiais', JSON.stringify(materiais));
    res.json({ message: 'Material solicitado com sucesso!' });
});

app.post('/ocorrencia', (req, res) => {
    const { descricao, urgencia } = req.body;
    const ocorrencias = JSON.parse(localStorage.getItem('ocorrencias')) || [];
    ocorrencias.push({ descricao, urgencia, status: 'Pendente' });
    localStorage.setItem('ocorrencias', JSON.stringify(ocorrencias));
    res.json({ message: 'Ocorrência registrada com sucesso!' });
});

app.listen(port, () => {
    console.log(`Servidor rodando em http://localhost:${port}`);
});

// ---------- Regras do jogo (fáceis de ajustar) ----------
var VITORIAS_PARA_GANHAR = 5;
var CHANCE_FUGA = 40;      // porcentagem
var PRECO_POCAO = 15;
var PRECO_FORCA = 25;

// ---------- Estado ----------
var jogador = {};
var inimigo = null;
var mensagens = [];   // linhas mostradas na caixa de resumo

function novoJogo() {
    jogador = {
        vida: 30,
        vidaMax: 30,
        forca: 5,
        ouro: 0,
        pocoes: 1,
        vitorias: 0
    };
    inimigo = null;
    mensagens = [];
    mostrarCena("inicio");
}

// ---------- Sorte ----------
function dado(lados) {
    return Math.floor(Math.random() * lados) + 1;
}

function escolherAleatorio(lista) {
    return lista[Math.floor(Math.random() * lista.length)];
}

function avisar(texto) {
    mensagens.push(texto);
}

// ---------- Inimigos ----------
var inimigosPossiveis = [
    { nome: "Gladiador Tracídio", emoji: "🪓", vida: 18, forca: 4 },
    { nome: "Retário da Grécia", emoji: "🔱", vida: 15, forca: 5 },
    { nome: "Leão Faminto", emoji: "🦁", vida: 22, forca: 6 },
    { nome: "Campeão de Cartago", emoji: "🛡️", vida: 26, forca: 7 }
];

function sortearInimigo() {
    var base = escolherAleatorio(inimigosPossiveis);
    inimigo = {
        nome: base.nome,
        emoji: base.emoji,
        vida: base.vida + jogador.vitorias * 3,
        forca: base.forca + Math.floor(jogador.vitorias / 2)
    };
}

// ---------- Eventos entre as lutas ----------
var eventos = [
    {
        emoji: "💰",
        texto: "Você encontra uma bolsa de moedas esquecida nos corredores.",
        efeito: function () {
            var ganho = dado(10) + 5;
            jogador.ouro += ganho;
            avisar("💰 +" + ganho + " de ouro.");
        }
    },
    {
        emoji: "🍷",
        texto: "Uma escrava te oferece um cantil de vinho misterioso.",
        efeito: function () {
            if (dado(2) === 1) {
                var cura = dado(8) + 3;
                var antes = jogador.vida;
                jogador.vida = Math.min(jogador.vidaMax, jogador.vida + cura);
                avisar("❤️ Era um bom vinho! +" + (jogador.vida - antes) + " de vida.");
            } else {
                var dano = dado(4);
                jogador.vida -= dano;
                avisar("🤢 Estava estragado. -" + dano + " de vida.");
            }
        }
    },
    {
        emoji: "🧔",
        texto: "Um velho treinador oferece te ensinar um golpe novo.",
        efeito: function () {
            jogador.forca += 1;
            avisar("💪 +1 de força.");
        }
    },
    {
        emoji: "🧪",
        texto: "Você acha uma poção de cura jogada num canto.",
        efeito: function () {
            jogador.pocoes += 1;
            avisar("🧪 +1 poção.");
        }
    },
    {
        emoji: "🪤",
        texto: "Você pisa numa armadilha escondida na areia.",
        efeito: function () {
            var dano = dado(6);
            jogador.vida -= dano;
            avisar("💥 Espinhos! -" + dano + " de vida.");
        }
    }
];

// ---------- Cenas ----------
var eventoAtual = null;

var cenas = {
    inicio: {
        imagem: function () { return "🏛️"; },
        texto: function () {
            return "Você acorda na areia quente da arena. Vença " + VITORIAS_PARA_GANHAR + " lutas para conquistar a liberdade.";
        },
        dica: function () {
            return "Regras: você perde se a vida chegar a zero. Entre as lutas pode aparecer um evento ou um mercador.";
        },
        opcoes: function () {
            return [
                { texto: "Entrar na arena", acao: function () { irPara("encontro"); } }
            ];
        }
    },

    encontro: {
        aoEntrar: function () {
            sortearInimigo();
        },
        imagem: function () { return inimigo.emoji; },
        texto: function () {
            return inimigo.nome + " aparece! Vida dele: " + inimigo.vida + " | Força dele: " + inimigo.forca + ".";
        },
        dica: function () {
            return "Dica: o dado de ataque é d6 + sua força. Chance de crítico (dano dobrado) e de erro: 5% cada.";
        },
        opcoes: function () {
            return [
                {
                    texto: "⚔️ Atacar",
                    detalhe: "Dano: dado de 6 + sua força (" + jogador.forca + ")",
                    acao: atacar
                },
                {
                    texto: "🛡️ Defender",
                    detalhe: "Reduz o dano que você recebe pela metade, mas não causa dano",
                    acao: defender
                },
                {
                    texto: "🧪 Usar poção (" + jogador.pocoes + ")",
                    detalhe: "Recupera de 7 a 14 de vida. Você perde a vez",
                    desativado: jogador.pocoes <= 0 || jogador.vida >= jogador.vidaMax,
                    acao: usarPocao
                },
                {
                    texto: "🏃 Tentar fugir",
                    detalhe: CHANCE_FUGA + "% de chance. Se falhar, o inimigo ataca",
                    acao: fugir
                }
            ];
        }
    },

    resumo: {
        imagem: function () { return "🎉"; },
        texto: function () {
            return "Vitória! Você derrotou " + inimigo.nome + ". (" + jogador.vitorias + "/" + VITORIAS_PARA_GANHAR + ")";
        },
        dica: function () {
            return "O ouro serve para comprar poções e força com o mercador.";
        },
        opcoes: function () {
            return [
                { texto: "Continuar", acao: function () { irPara(proximaCena); } }
            ];
        }
    },

    evento: {
        aoEntrar: function () {
            eventoAtual = escolherAleatorio(eventos);
            eventoAtual.efeito();
            if (jogador.vida <= 0) {
                avisar("Você não resistiu...");
            }
        },
        imagem: function () { return eventoAtual.emoji; },
        texto: function () { return eventoAtual.texto; },
        dica: function () { return ""; },
        opcoes: function () {
            if (jogador.vida <= 0) {
                return [{ texto: "Continuar", acao: function () { irPara("derrota"); } }];
            }
            return [
                { texto: "Seguir para a próxima luta", acao: function () { irPara("encontro"); } }
            ];
        }
    },

    mercador: {
        imagem: function () { return "🧙"; },
        texto: function () {
            return "Um mercador te chama nas sombras. Você tem " + jogador.ouro + " de ouro.";
        },
        dica: function () {
            return "Poção: +1 poção. Treino: +1 força permanente.";
        },
        opcoes: function () {
            return [
                {
                    texto: "🧪 Comprar poção (" + PRECO_POCAO + " ouro)",
                    desativado: jogador.ouro < PRECO_POCAO,
                    acao: function () { comprar("pocao"); }
                },
                {
                    texto: "💪 Treinar força (" + PRECO_FORCA + " ouro)",
                    desativado: jogador.ouro < PRECO_FORCA,
                    acao: function () { comprar("forca"); }
                },
                { texto: "Sair e voltar à arena", acao: function () { irPara("encontro"); } }
            ];
        }
    },

    vitoria: {
        imagem: function () { return "🏆"; },
        texto: function () {
            return "A multidão te aclama e o imperador te concede a liberdade. Você venceu " + jogador.vitorias + " lutas e é uma lenda!";
        },
        dica: function () { return "Ouro final: " + jogador.ouro; },
        opcoes: function () {
            return [{ texto: "Jogar de novo", acao: novoJogo }];
        }
    },

    derrota: {
        imagem: function () { return "💀"; },
        texto: function () {
            return "Você tombou na arena depois de " + jogador.vitorias + " vitórias. Fim de jogo.";
        },
        dica: function () { return ""; },
        opcoes: function () {
            return [{ texto: "Tentar de novo", acao: novoJogo }];
        }
    }
};

var proximaCena = "encontro";

// ---------- Ações de combate ----------
function atacar() {
    var acerto = dado(20);

    if (acerto === 1) {
        avisar("😬 Você errou o golpe!");
    } else {
        var dano = dado(6) + jogador.forca;
        if (acerto === 20) {
            dano = dano * 2;
            avisar("💥 CRÍTICO! Você causou " + dano + " de dano.");
        } else {
            avisar("⚔️ Você causou " + dano + " de dano.");
        }
        inimigo.vida -= dano;
    }

    resolverRodada(false);
}

function defender() {
    avisar("🛡️ Você levantou o escudo.");
    resolverRodada(true);
}

function usarPocao() {
    jogador.pocoes -= 1;
    var cura = dado(8) + 6;
    var antes = jogador.vida;
    jogador.vida = Math.min(jogador.vidaMax, jogador.vida + cura);
    avisar("🧪 Poção usada: +" + (jogador.vida - antes) + " de vida.");
    resolverRodada(false);
}

function fugir() {
    if (dado(100) <= CHANCE_FUGA) {
        avisar("🏃 Você escapou por pouco!");
        irPara(escolherAleatorio(["evento", "mercador"]));
    } else {
        avisar("😣 A fuga falhou!");
        resolverRodada(false);
    }
}

// Vez do inimigo e decisão do que vem depois.
function resolverRodada(defendendo) {
    // Inimigo morreu: mostra o resumo da vitória
    if (inimigo.vida <= 0) {
        jogador.vitorias += 1;
        var ouro = dado(12) + 5;
        jogador.ouro += ouro;
        avisar("💰 Você ganhou " + ouro + " de ouro.");

        if (jogador.vitorias >= VITORIAS_PARA_GANHAR) {
            proximaCena = "vitoria";
        } else {
            proximaCena = escolherAleatorio(["evento", "evento", "mercador"]);
        }
        irPara("resumo");
        return;
    }

    // Turno do inimigo
    if (dado(20) <= 4) {
        avisar("🙏 O inimigo errou o ataque.");
    } else {
        var danoInimigo = dado(4) + inimigo.forca;
        if (defendendo) {
            danoInimigo = Math.floor(danoInimigo / 2);
            avisar("🛡️ O escudo absorveu parte do golpe.");
        }
        jogador.vida -= danoInimigo;
        avisar("🩸 O inimigo causou " + danoInimigo + " de dano em você.");
    }

    if (jogador.vida <= 0) {
        avisar("Você não resistiu...");
        irPara("derrota");
    } else {
        mostrarCena("encontro", true);
    }
}

// ---------- Mercador ----------
function comprar(item) {
    if (item === "pocao" && jogador.ouro >= PRECO_POCAO) {
        jogador.ouro -= PRECO_POCAO;
        jogador.pocoes += 1;
        avisar("🧪 Você comprou uma poção (-" + PRECO_POCAO + " ouro).");
    } else if (item === "forca" && jogador.ouro >= PRECO_FORCA) {
        jogador.ouro -= PRECO_FORCA;
        jogador.forca += 1;
        avisar("💪 Você treinou: +1 de força (-" + PRECO_FORCA + " ouro).");
    } else {
        avisar("Ouro insuficiente.");
    }
    mostrarCena("mercador", true);
}

// ---------- Motor do jogo ----------
var statusEl = document.getElementById("status");
var imagemEl = document.getElementById("imagem");
var textoEl = document.getElementById("texto");
var resultadoEl = document.getElementById("resultado");
var opcoesEl = document.getElementById("opcoes");
var dicaEl = document.getElementById("dica");

function irPara(nome) {
    mostrarCena(nome, false);
}

// repetir = true redesenha a cena sem rodar o aoEntrar de novo
function mostrarCena(nome, repetir) {
    var cena = cenas[nome];

    if (!repetir && cena.aoEntrar) {
        cena.aoEntrar();
    }

    statusEl.innerHTML =
        "<span>❤️ " + Math.max(0, jogador.vida) + "/" + jogador.vidaMax + "</span>" +
        "<span>💪 " + jogador.forca + "</span>" +
        "<span>💰 " + jogador.ouro + "</span>" +
        "<span>🧪 " + jogador.pocoes + "</span>" +
        "<span>🏆 " + jogador.vitorias + "/" + VITORIAS_PARA_GANHAR + "</span>";

    imagemEl.textContent = cena.imagem();
    textoEl.textContent = cena.texto();
    dicaEl.textContent = cena.dica ? cena.dica() : "";

    // Caixa de resumo com as mensagens acumuladas
    resultadoEl.innerHTML = "";
    mensagens.forEach(function (linha) {
        var p = document.createElement("p");
        p.textContent = linha;
        resultadoEl.appendChild(p);
    });
    mensagens = [];

    opcoesEl.innerHTML = "";
    cena.opcoes().forEach(function (opcao) {
        var botao = document.createElement("button");
        botao.textContent = opcao.texto;
        if (opcao.detalhe) {
            var small = document.createElement("small");
            small.textContent = opcao.detalhe;
            botao.appendChild(small);
        }
        if (opcao.desativado) {
            botao.disabled = true;
        } else {
            botao.addEventListener("click", opcao.acao);
        }
        opcoesEl.appendChild(botao);
    });
}

novoJogo();
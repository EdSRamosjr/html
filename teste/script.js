var canvas = document.getElementById("canvas");
var ctx = canvas.getContext("2d");

// Bola
var ballx = canvas.width / 2;
var bally = canvas.height / 2;
var ballRadius = 10;
var ballSpeedx = 3;
var ballSpeedy = -3;

// Raquete
var paddleWidth = 100;
var paddleHeight = 10;
var paddleX = (canvas.width - paddleWidth) / 2;
var paddleSpeed = 6;

// Teclas
var direitaApertada = false;
var esquerdaApertada = false;

var startButton = document.getElementById("start-button");
var intervalo = null;

startButton.addEventListener("click", startGame);
document.addEventListener("keydown", teclaApertada);
document.addEventListener("keyup", teclaSolta);

function teclaApertada(e) {
    if (e.key === "ArrowRight") {
        direitaApertada = true;
    } else if (e.key === "ArrowLeft") {
        esquerdaApertada = true;
    }
}

function teclaSolta(e) {
    if (e.key === "ArrowRight") {
        direitaApertada = false;
    } else if (e.key === "ArrowLeft") {
        esquerdaApertada = false;
    }
}

function startGame() {
    if (intervalo === null) {
        intervalo = setInterval(draw, 10);
    }
}

function drawBall() {
    ctx.beginPath();
    ctx.arc(ballx, bally, ballRadius, 0, Math.PI * 2);
    ctx.fillStyle = "#0095DD";
    ctx.fill();
    ctx.closePath();
}

function drawPaddle() {
    ctx.beginPath();
    ctx.rect(paddleX, canvas.height - paddleHeight, paddleWidth, paddleHeight);
    ctx.fillStyle = "#0095DD";
    ctx.fill();
    ctx.closePath();
}

function movePaddle() {
    if (direitaApertada && paddleX < canvas.width - paddleWidth) {
        paddleX += paddleSpeed;
    }
    if (esquerdaApertada && paddleX > 0) {
        paddleX -= paddleSpeed;
    }
}

function moveBall() {
    ballx += ballSpeedx;
    bally += ballSpeedy;

    // Paredes esquerda e direita
    if (ballx + ballRadius > canvas.width || ballx - ballRadius < 0) {
        ballSpeedx = -ballSpeedx;
    }

    // Teto
    if (bally - ballRadius < 0) {
        ballSpeedy = -ballSpeedy;
    }

    // Chão: bate na raquete ou perde
    if (bally + ballRadius > canvas.height - paddleHeight) {
        if (ballx > paddleX && ballx < paddleX + paddleWidth) {
            ballSpeedy = -ballSpeedy;
        } else if (bally + ballRadius > canvas.height) {
            fimDeJogo();
        }
    }
}

function fimDeJogo() {
    clearInterval(intervalo);
    intervalo = null;
    alert("Fim de jogo! Clique em play para tentar de novo.");
    ballx = canvas.width / 2;
    bally = canvas.height / 2;
    ballSpeedx = 3;
    ballSpeedy = -3;
    paddleX = (canvas.width - paddleWidth) / 2;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawBall();
    drawPaddle();
}

function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawBall();
    drawPaddle();
    movePaddle();
    moveBall();
}
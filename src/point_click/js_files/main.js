const gameCanvas = document.getElementById("game-canvas");
const gameContext = gameCanvas.getContext("2d");
gameCanvas.width = window.innerWidth;
gameCanvas.height = window.innerHeight;

const textElement = document.getElementById("title");
const charImg = document.getElementById("gator");
textElement.innerText = "Score: 0";
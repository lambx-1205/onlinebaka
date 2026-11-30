(() => {
  "use strict";
  const SIZE = 15;
  const CELL_COUNT = SIZE * SIZE;
  const board = document.getElementById("debug-board");
  const grid = document.getElementById("debug-grid");
  const stoneTotal = document.getElementById("stone-total");
  const status = document.getElementById("debug-status");
  const lineWidthLabel = document.getElementById("line-width-label");
  const cells = [];

  function createGridLines() {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    const inset = 50;
    const end = 1350;
    const step = 100;
    const commands = [];
    for (let index = 0; index < SIZE; index += 1) {
      const position = inset + index * step;
      commands.push("M" + position + " " + inset + "V" + end);
      commands.push("M" + inset + " " + position + "H" + end);
    }
    path.setAttribute("d", commands.join(" "));
    grid.appendChild(path);
  }

  function countStones() {
    const count = cells.reduce((total, cell) => total + (cell.dataset.stone ? 1 : 0), 0);
    stoneTotal.textContent = count + " STONES";
  }

  function setStone(index, value) {
    const cell = cells[index];
    cell.dataset.stone = value;
    cell.classList.toggle("black", value === "black");
    cell.classList.toggle("white", value === "white");
    const row = Math.floor(index / SIZE) + 1;
    const column = (index % SIZE) + 1;
    const label = value === "black" ? "黒" : (value === "white" ? "白" : "空");
    cell.setAttribute("aria-label", row + "行" + column + "列、" + label);
    cell.setAttribute("aria-pressed", value ? "true" : "false");
  }

  function createBoard() {
    const fragment = document.createDocumentFragment();
    for (let index = 0; index < CELL_COUNT; index += 1) {
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "debug-cell";
      cell.setAttribute("role", "gridcell");
      cell.dataset.stone = "";
      cell.setAttribute("aria-pressed", "false");
      cell.setAttribute("aria-label", (Math.floor(index / SIZE) + 1) + "行" + (index % SIZE + 1) + "列、空");
      cell.addEventListener("click", () => {
        const current = cell.dataset.stone;
        const next = current === "" ? "black" : (current === "black" ? "white" : "");
        setStone(index, next);
        countStones();
        status.textContent = next === "black" ? "黒石を配置しました。" : (next === "white" ? "白石を配置しました。" : "石を取り除きました。");
      });
      cells.push(cell);
      fragment.appendChild(cell);
    }
    board.insertBefore(fragment, grid);
  }

  function clearBoard() {
    cells.forEach((cell, index) => setStone(index, ""));
    countStones();
    status.textContent = "盤面をクリアしました。";
  }

  function placeSample() {
    clearBoard();
    const sample = [
      [7, 7, "black"], [7, 8, "white"], [8, 8, "black"],
      [6, 7, "white"], [8, 6, "black"], [9, 9, "white"],
      [5, 5, "black"], [5, 6, "white"], [10, 7, "black"],
      [3, 11, "white"], [11, 3, "black"], [12, 12, "white"]
    ];
    sample.forEach(([row, column, color]) => setStone(row * SIZE + column, color));
    countStones();
    status.textContent = "黒石・白石のサンプルを配置しました。";
  }

  document.getElementById("clear-button").addEventListener("click", clearBoard);
  document.getElementById("sample-button").addEventListener("click", placeSample);
  document.querySelectorAll("[data-line-width]").forEach((button) => {
    button.addEventListener("click", () => {
      const width = button.dataset.lineWidth;
      board.dataset.lineWidth = width;
      document.querySelectorAll("[data-line-width]").forEach((item) => {
        item.setAttribute("aria-pressed", item === button ? "true" : "false");
      });
      lineWidthLabel.textContent = width === "thin" ? "細" : (width === "thick" ? "太" : "標準");
      status.textContent = "格子の線幅を「" + lineWidthLabel.textContent + "」に変更しました。";
    });
  });
  document.getElementById("grid-toggle").addEventListener("click", (event) => {
    const button = event.currentTarget;
    const visible = button.getAttribute("aria-pressed") !== "true";
    button.setAttribute("aria-pressed", visible ? "true" : "false");
    button.textContent = visible ? "表示中" : "非表示";
    grid.classList.toggle("is-hidden", !visible);
    status.textContent = visible ? "格子を表示しました。" : "格子を非表示にしました。";
  });

  createGridLines();
  createBoard();
  countStones();
})();

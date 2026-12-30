(function () {
  "use strict";

  const CMemory = window.CMemory;

  const SAMPLES = [
    {
      id: "dangling",
      name: "悬垂指针",
      code: `#include <stdio.h>
#include <stdlib.h>

int g_count = 2;          // 静态区：全局变量
static int s_limit = 3;   // 静态区：文件内静态变量

int main() {
    int a = 10;
    int b = 20;
    int *p = &a;
    int *q = &b;

    p = q;                // p 从 a 改指向 b

    int *heap = (int *)malloc(sizeof(int));
    *heap = 42;

    printf("a=%d, b=%d, *p=%d\\n", a, b, *p);
    printf("heap value = %d\\n", *heap);

    free(heap);           // heap 仍保存原地址，成为悬垂指针
    printf("free 之后 heap 仍保留原地址\\n");

    return 0;
}
`,
    },
    {
      id: "scope",
      name: "离开作用域",
      code: `#include <stdio.h>

int main() {
    int *p = NULL;

    {
        int secret = 7;
        p = &secret;      // p 指向块内局部变量
    }                     // secret 离开作用域，p 变成悬垂指针

    int after = 3;
    printf("p 仍保存着已经失效的地址\\n");

    return 0;
}
`,
    },
    {
      id: "heap",
      name: "堆上的链表",
      code: `#include <stdio.h>
#include <stdlib.h>

struct Node {
    int val;
    struct Node *next;
};

int main() {
    struct Node *first = (struct Node *)malloc(sizeof(struct Node));
    struct Node *second = (struct Node *)malloc(sizeof(struct Node));

    first->val = 1;
    second->val = 2;
    first->next = second;
    second->next = NULL;

    free(second);         // first->next 与 second 都变成悬垂指针

    return 0;
}
`,
    },
    {
      id: "array",
      name: "数组与指针",
      code: `#include <stdio.h>

int main() {
    int arr[5] = {10, 20, 30, 40, 50};
    int *p = arr;         // 指向 arr[0]
    int *q = &arr[3];     // 指向 arr[3]

    *q = 99;
    p++;                  // 指向 arr[1]

    printf("arr[0]=%d, *p=%d, arr[3]=%d\\n", arr[0], *p, arr[3]);
    return 0;
}
`,
    },
    {
      id: "recursion",
      name: "递归栈帧",
      code: `#include <stdio.h>

int fib(int n) {
    if (n <= 1) return n;
    return fib(n - 1) + fib(n - 2);
}

int main() {
    int result = fib(4);
    printf("fib(4) = %d\\n", result);
    return 0;
}
`,
    },
    {
      id: "static",
      name: "静态区与字符串",
      code: `#include <stdio.h>

char *banner = "stack trace";
int counter = 0;

int main() {
    int x = 5;
    int *p = &x;
    counter++;

    printf("%s / %d\\n", banner, *p);
    return 0;
    }
`,
    },
    {
      id: "input",
      name: "标准输入 scanf",
      code: `#include <stdio.h>

int main() {
    int a = 0, b = 0;
    printf("请输入两个整数：");
    scanf("%d %d", &a, &b);
    int sum = a + b;
    printf("%d + %d = %d\\n", a, b, sum);
    return 0;
}
`,
    },
    {
      id: "swap",
      name: "交换滚木",
      code: `#include <stdio.h>

void swap(int *a, int *b) {
    int *t = a;
    a = b;
    b = t;
}

int main() {
    int x = 1, y = 2;
    swap(&x, &y);
    printf("x=%d, y=%d", x, y);
}
`,
    },
  ];

  const LAYOUT = {
    padX: 24,
    staticW: 168,
    stackW: 258,
    heapW: 218,
    minCorridor: 64,
    topBase: 10,
    regionHead: 38,
    contentOffset: 42,
    blockGap: 12,
    varGap: 8,
    frameGap: 16,
    blockHeader: 26,
    rowH: 20,
    rowTop: 1,
    rowCenter: 10,
    blockBottom: 1,
    moreH: 15,
    returnHeader: 24,
    returnRowH: 20,
    returnPad: 2,
    returnGap: 8,
    maxRows: 8,
    minContentH: 250,
    stageBottom: 15,
  };

  const ARROW_MORPH_POINTS = 36;

  const KIND_LABELS = {
    init: "INIT",
    call: "CALL",
    decl: "DECL",
    exec: "EXEC",
    alloc: "ALLOC",
    free: "FREE",
    io: "I/O",
    branch: "BRANCH",
    return: "RETURN",
    error: "ERROR",
    end: "END",
    scope: "SCOPE",
    input: "INPUT",
  };

  const els = {
    statusPill: document.getElementById("statusPill"),
    statusText: document.getElementById("statusText"),
    code: document.getElementById("code"),
    gutter: document.getElementById("gutter"),
    highlight: document.getElementById("highlight"),
    activeLine: document.getElementById("activeLine"),
    editorShell: document.getElementById("editorShell"),
    codePlaceholder: document.getElementById("codePlaceholder"),
    exampleSelect: document.getElementById("exampleSelect"),
    newBtn: document.getElementById("newBtn"),
    resetBtn: document.getElementById("resetBtn"),
    dirtyBadge: document.getElementById("dirtyBadge"),
    firstBtn: document.getElementById("firstBtn"),
    prevBtn: document.getElementById("prevBtn"),
    playBtn: document.getElementById("playBtn"),
    playIcon: document.getElementById("playIcon"),
    nextBtn: document.getElementById("nextBtn"),
    lastBtn: document.getElementById("lastBtn"),
    scrubber: document.getElementById("scrubber"),
    stepNow: document.getElementById("stepNow"),
    stepTotal: document.getElementById("stepTotal"),
    stepIndex: document.getElementById("stepIndex"),
    stepMessage: document.getElementById("stepMessage"),
    stepLine: document.getElementById("stepLine"),
    stepCode: document.getElementById("stepCode"),
    callStack: document.getElementById("callStack"),
    stepKind: document.getElementById("stepKind"),
    errorStrip: document.getElementById("errorStrip"),
    errorText: document.getElementById("errorText"),
    memoryScroll: document.getElementById("memoryScroll"),
    memoryStage: document.getElementById("memoryStage"),
    regionsLayer: document.getElementById("regionsLayer"),
    framesLayer: document.getElementById("framesLayer"),
    blocksLayer: document.getElementById("blocksLayer"),
    exitLayer: document.getElementById("exitLayer"),
    arrowLayer: document.getElementById("arrowLayer"),
    stageEmpty: document.getElementById("stageEmpty"),
    consoleOutput: document.getElementById("consoleOutput"),
    consoleMeta: document.getElementById("consoleMeta"),
    consolePanel: document.getElementById("consolePanel"),
    stdinForm: document.getElementById("stdinForm"),
    stdinInput: document.getElementById("stdinInput"),
    stdinEofBtn: document.getElementById("stdinEofBtn"),
    helpModal: document.getElementById("helpModal"),
    helpBtn: document.getElementById("helpBtn"),
    closeHelp: document.getElementById("closeHelp"),
  };

  const state = {
    trace: [],
    index: 0,
    error: null,
    dirty: false,
    playing: false,
    timer: null,
    previewIndex: null,
    blockRects: new Map(),
    frameElements: new Map(),
    returnBlockElements: new Map(),
    pointerArrows: new Map(),
    returnIds: new Set(),
    enteringBlockIds: new Set(),
    enteringFrameIds: new Set(),
    enteringReturnKeys: new Set(),
    newReturnIds: new Set(),
    lastRenderedTrace: null,
    lastConsoleLength: -1,
    stdin: "",
    stdinEof: false,
    pendingInput: null,
    autoResumeOnInput: false,
    initialized: false,
    empty: true,
  };

  /* ------------------------------------------------------------------ */
  /* Boot                                                               */
  /* ------------------------------------------------------------------ */

  function init() {
    if (state.initialized) return;
    state.initialized = true;

    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "打开示例…";
    els.exampleSelect.appendChild(placeholder);

    for (const sample of SAMPLES) {
      const option = document.createElement("option");
      option.value = sample.id;
      option.textContent = sample.name;
      els.exampleSelect.appendChild(option);
    }

    bindEvents();
    showEmptyFile();
  }

  function showEmptyFile() {
    stopPlayback();
    state.trace = [];
    state.index = 0;
    state.error = null;
    state.previewIndex = null;
    state.dirty = false;
    state.empty = true;
    state.lastConsoleLength = -1;
    els.exampleSelect.value = "";
    els.code.value = "";
    resetStdin();
    updateEditor();
    updateDirtyBadge();
    renderNoTrace();
  }

  function resetStdin() {
    state.stdin = "";
    state.stdinEof = false;
    state.pendingInput = null;
    if (els.stdinInput) els.stdinInput.value = "";
    if (els.stdinForm) els.stdinForm.hidden = true;
    if (els.consolePanel) els.consolePanel.classList.remove("has-input");
  }

  function submitStdinLine() {
    if (!state.pendingInput) return;
    const waitingIndex = state.index;
    const autoResume = state.autoResumeOnInput;
    state.stdin += `${els.stdinInput.value}\n`;
    els.stdinInput.value = "";
    runProgram({ keepInput: true, resumeIndex: waitingIndex, autoResume });
  }

  function submitStdinEof() {
    if (!state.pendingInput) return;
    const waitingIndex = state.index;
    const autoResume = state.autoResumeOnInput;
    if (els.stdinInput.value.length) state.stdin += els.stdinInput.value;
    els.stdinInput.value = "";
    state.stdinEof = true;
    runProgram({ keepInput: true, resumeIndex: waitingIndex, autoResume });
  }

  function updateStdinUI(snapshot) {
    const waiting = !!(state.pendingInput && snapshot && state.index === state.trace.length - 1);
    if (!waiting) {
      els.stdinForm.hidden = true;
      els.consolePanel.classList.remove("has-input");
      return;
    }

    const wasHidden = els.stdinForm.hidden;
    els.stdinForm.hidden = false;
    els.consolePanel.classList.add("has-input");
    els.consoleMeta.textContent = "stdin · 等待输入";
    els.stdinInput.placeholder = `${stdinInputLabel(state.pendingInput)} 需要输入，按 Enter 发送`;
    if (wasHidden) {
      window.requestAnimationFrame(() => els.stdinInput.focus());
    }
  }

  function stdinInputLabel(request) {
    if (!request) return "输入";
    if (request.kind === "getchar") return "getchar()";
    if (request.kind === "gets") return "gets()";
    const format = String(request.format || "")
      .replace(/\r/g, "\\r")
      .replace(/\n/g, "\\n");
    return `scanf("${format}")`;
  }

  function bindEvents() {
    els.code.addEventListener("input", () => {
      stopPlayback();
      state.dirty = true;
      state.empty = false;
      if (state.pendingInput) {
        state.pendingInput = null;
        const snapshot = state.trace[state.index];
        if (snapshot) renderConsole(snapshot);
        updateStdinUI(null);
        updateControls();
      }
      updateEditor();
      updateDirtyBadge();
      updateStatus();
    });
    els.code.addEventListener("scroll", syncEditorScroll);

    els.code.addEventListener("keydown", handleEditorKeydown);

    els.exampleSelect.addEventListener("change", () => {
      const sample = SAMPLES.find((item) => item.id === els.exampleSelect.value);
      if (!sample) return;
      stopPlayback();
      els.code.value = sample.code;
      state.dirty = false;
      state.empty = false;
      updateEditor();
      updateDirtyBadge();
      els.exampleSelect.value = "";
      runProgram({ preview: true });
    });

    els.newBtn.addEventListener("click", () => {
      showEmptyFile();
      els.code.focus();
    });

    els.resetBtn.addEventListener("click", () => {
      stopPlayback();
      runProgram({ preview: false });
    });

    els.firstBtn.addEventListener("click", () => {
      stopPlayback();
      goTo(0);
    });
    els.prevBtn.addEventListener("click", () => {
      stopPlayback();
      goTo(state.index - 1);
    });
    els.nextBtn.addEventListener("click", () => {
      stopPlayback();
      goTo(state.index + 1);
    });
    els.lastBtn.addEventListener("click", () => {
      stopPlayback();
      goTo(state.trace.length - 1);
    });
    els.playBtn.addEventListener("click", togglePlayback);
    els.scrubber.addEventListener("input", () => {
      stopPlayback();
      goTo(Number(els.scrubber.value));
    });

    els.stdinForm.addEventListener("submit", (event) => {
      event.preventDefault();
      submitStdinLine();
    });
    els.stdinEofBtn.addEventListener("click", submitStdinEof);

    els.helpBtn.addEventListener("click", openHelp);
    els.closeHelp.addEventListener("click", closeHelp);
    els.helpModal.addEventListener("click", (event) => {
      if (event.target === els.helpModal) closeHelp();
    });

    document.addEventListener("keydown", handleGlobalKeydown);

    let resizeTimer = null;
    window.addEventListener("resize", () => {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (state.trace.length) render();
      }, 140);
    });
  }

  function handleGlobalKeydown(event) {
    if (!els.helpModal.hidden) {
      if (event.key === "Escape") closeHelp();
      return;
    }

    const tag = event.target && event.target.tagName;
    const typing = tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT";
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      runProgram({ preview: false });
      return;
    }
    if (typing) return;

    if (event.key === "ArrowLeft") {
      event.preventDefault();
      stopPlayback();
      goTo(state.index - 1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      stopPlayback();
      goTo(state.index + 1);
    } else if (event.key === " ") {
      event.preventDefault();
      togglePlayback();
    } else if (event.key === "Home") {
      event.preventDefault();
      stopPlayback();
      goTo(0);
    } else if (event.key === "End") {
      event.preventDefault();
      stopPlayback();
      goTo(state.trace.length - 1);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Editor                                                             */
  /* ------------------------------------------------------------------ */

  function updateEditor() {
    const source = els.code.value;
    els.highlight.innerHTML = highlightCode(source);
    if (els.codePlaceholder) els.codePlaceholder.hidden = source.length > 0;
    const lineCount = source.split("\n").length;
    const lines = [];
    for (let i = 1; i <= lineCount; i++) {
      lines.push(`<div class="ln" data-line="${i}">${i}</div>`);
    }
    els.gutter.innerHTML = lines.join("");
    syncEditorScroll();
    updateEditorActiveLine();
  }

  function syncEditorScroll() {
    els.highlight.scrollTop = els.code.scrollTop;
    els.highlight.scrollLeft = els.code.scrollLeft;
    els.gutter.scrollTop = els.code.scrollTop;
    updateEditorActiveLine();
  }

  function updateEditorActiveLine() {
    const snapshot = state.trace[state.index];
    const line = snapshot ? snapshot.line : (state.error && state.error.line) || 1;
    const errorLine = state.error && state.error.line;
    const top = 14 + (line - 1) * 23 - els.code.scrollTop;
    els.activeLine.style.top = `${top}px`;
    const visible = top >= 10 && top <= els.code.clientHeight - 12;
    els.activeLine.hidden = !visible;
    els.activeLine.classList.toggle("is-error", !!errorLine && line === errorLine);

    for (const node of els.gutter.children) {
      const n = Number(node.dataset.line);
      node.classList.toggle("active", n === line);
      node.classList.toggle("error", !!errorLine && n === errorLine);
    }
  }

  function insertAtCursor(text) {
    const start = els.code.selectionStart;
    const end = els.code.selectionEnd;
    els.code.setRangeText(text, start, end, "end");
    els.code.dispatchEvent(new Event("input", { bubbles: true }));
  }

  const PAIRS = {
    "(": ")",
    "[": "]",
    "{": "}",
    '"': '"',
    "'": "'",
  };

  function handleEditorKeydown(event) {
    if (event.isComposing) return;
    if (event.key === "Tab") {
      event.preventDefault();
      insertAtCursor("    ");
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;

    const code = els.code;
    const value = code.value;
    const start = code.selectionStart;
    const end = code.selectionEnd;
    const collapsed = start === end;

    if (event.key === "Enter") {
      handleEditorEnter(event);
      return;
    }

    if (event.key === "Backspace" && collapsed && start > 0) {
      const before = value[start - 1];
      const after = value[start];
      if (PAIRS[before] && PAIRS[before] === after) {
        event.preventDefault();
        code.setRangeText("", start - 1, start + 1, "end");
        code.dispatchEvent(new Event("input", { bubbles: true }));
        return;
      }
    }

    if (!collapsed && PAIRS[event.key]) {
      event.preventDefault();
      const selected = value.slice(start, end);
      const closing = PAIRS[event.key];
      code.setRangeText(`${event.key}${selected}${closing}`, start, end, "end");
      code.setSelectionRange(start + 1, start + 1 + selected.length);
      code.dispatchEvent(new Event("input", { bubbles: true }));
      return;
    }

    if (collapsed && value[start] === event.key) {
      const closing = [")", "]", "}", '"', "'"].includes(event.key);
      if (closing) {
        event.preventDefault();
        code.setSelectionRange(start + 1, start + 1);
        return;
      }
    }

    if ((event.key === '"' || event.key === "'") && collapsed) {
      const previous = start > 0 ? value[start - 1] : "";
      const next = value[start] || "";
      // Do not turn an apostrophe inside a word (don't) into a quoted pair.
      if (/[A-Za-z0-9_]/.test(previous) || /[A-Za-z0-9_]/.test(next)) return;
    }

    if (collapsed && PAIRS[event.key]) {
      event.preventDefault();
      const closing = PAIRS[event.key];
      code.setRangeText(`${event.key}${closing}`, start, start, "end");
      code.setSelectionRange(start + 1, start + 1);
      code.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }

  function handleEditorEnter(event) {
    event.preventDefault();
    const code = els.code;
    const value = code.value;
    const start = code.selectionStart;
    const end = code.selectionEnd;
    const lineStart = value.lastIndexOf("\n", start - 1) + 1;
    const indent = (value.slice(lineStart).match(/^[ \t]*/) || [""])[0];
    const before = start > 0 ? value[start - 1] : "";
    const after = end < value.length ? value[end] : "";
    const pairs = { "{": "}", "(": ")", "[": "]" };
    const isOpenPair = start === end && pairs[before] === after;

    if (isOpenPair) {
      const inner = `${indent}    `;
      const text = `\n${inner}\n${indent}`;
      code.setRangeText(text, start, end, "end");
      const caret = start + 1 + inner.length;
      code.setSelectionRange(caret, caret);
    } else {
      const extra = before === "{" || before === "(" || before === "[" ? "    " : "";
      const text = `\n${indent}${extra}`;
      code.setRangeText(text, start, end, "end");
      const caret = start + text.length;
      code.setSelectionRange(caret, caret);
    }
    code.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function highlightCode(source) {
    const keywords = new Set([
      "if", "else", "while", "for", "return", "break", "continue", "struct",
      "sizeof", "static", "const", "void", "unsigned", "signed", "long", "short",
      "volatile", "extern",
    ]);
    const types = new Set(["int", "char", "float", "double", "long", "void", "struct"]);
    let out = "";
    let i = 0;

    function esc(s) {
      return s
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    }

    function span(cls, text) {
      out += `<span class="${cls}">${esc(text)}</span>`;
    }

    while (i < source.length) {
      const ch = source[i];
      const next = source[i + 1];

      if (ch === "/" && next === "/") {
        let j = i;
        while (j < source.length && source[j] !== "\n") j++;
        span("tok-comment", source.slice(i, j));
        i = j;
        continue;
      }

      if (ch === "/" && next === "*") {
        let j = i + 2;
        while (j < source.length && !(source[j] === "*" && source[j + 1] === "/")) j++;
        j = Math.min(source.length, j + 2);
        span("tok-comment", source.slice(i, j));
        i = j;
        continue;
      }

      if (ch === "#") {
        let j = i;
        while (j < source.length && source[j] !== "\n") j++;
        span("tok-pre", source.slice(i, j));
        i = j;
        continue;
      }

      if (ch === '"' || ch === "'") {
        let j = i + 1;
        while (j < source.length) {
          if (source[j] === "\\") {
            j += 2;
            continue;
          }
          if (source[j] === ch) {
            j++;
            break;
          }
          if (source[j] === "\n") break;
          j++;
        }
        span("tok-string", source.slice(i, j));
        i = j;
        continue;
      }

      if (/[0-9]/.test(ch)) {
        let j = i;
        while (j < source.length && /[0-9a-fA-FxX]/.test(source[j])) j++;
        while (j < source.length && /[uUlL]/.test(source[j])) j++;
        span("tok-number", source.slice(i, j));
        i = j;
        continue;
      }

      if (/[A-Za-z_]/.test(ch)) {
        let j = i + 1;
        while (j < source.length && /[A-Za-z0-9_]/.test(source[j])) j++;
        const word = source.slice(i, j);
        let k = j;
        while (k < source.length && /\s/.test(source[k])) k++;
        if (types.has(word)) span("tok-type", word);
        else if (keywords.has(word)) span("tok-keyword", word);
        else if (source[k] === "(") span("tok-func", word);
        else span("tok-ident", word);
        i = j;
        continue;
      }

      if (/[\s]/.test(ch)) {
        out += esc(ch);
        i++;
        continue;
      }

      span("tok-punct", ch);
      i++;
    }

    return out + "\n";
  }

  function updateDirtyBadge() {
    if (state.empty) {
      els.dirtyBadge.textContent = "空白文件";
    } else {
      els.dirtyBadge.textContent = state.dirty ? "代码已修改 · 待运行" : "已同步";
    }
    els.dirtyBadge.classList.toggle("is-dirty", state.dirty);
  }

  /* ------------------------------------------------------------------ */
  /* Program execution                                                  */
  /* ------------------------------------------------------------------ */

  function runProgram(options = {}) {
    const preview = !!options.preview;
    const autoResume = !!options.autoResume;
    stopPlayback();
    if (!options.keepInput) resetStdin();

    const source = els.code.value;
    if (!source.trim()) {
      showEmptyFile();
      return;
    }

    state.dirty = false;
    state.empty = false;
    updateDirtyBadge();

    const result = CMemory.run(source, {
      maxSteps: 3000,
      stdin: state.stdin,
      stdinEof: state.stdinEof,
    });
    state.trace = result.trace || [];
    state.error = result.error || null;
    state.pendingInput = result.pendingInput || null;
    state.previewIndex = null;
    state.lastConsoleLength = -1;

    if (!state.trace.length) {
      state.index = 0;
      renderNoTrace();
      return;
    }

    els.memoryScroll.scrollTop = 0;
    let index = 0;
    if (state.error) {
      index = state.trace.length - 1;
    } else if (options.resumeIndex != null) {
      index = Math.min(options.resumeIndex, state.trace.length - 1);
    } else if (preview && !state.pendingInput) {
      index = pickPreviewIndex(state.trace);
      if (index > 0) state.previewIndex = index;
    }
    if (options.resumeIndex != null) state.lastRenderedTrace = state.trace;
    state.index = Math.min(index, state.trace.length - 1);
    render();
    if (autoResume) {
      if (!state.error && state.index < state.trace.length - 1) {
        togglePlayback();
      } else if (state.pendingInput) {
        state.autoResumeOnInput = true;
      }
    }
  }

  function pickPreviewIndex(trace) {
    let idx = trace.findIndex((snap) =>
      snap.output.length > 0 &&
      snap.heap.some((obj) => obj.alive && obj.cells.some((cell) => !cell.raw)) &&
      snap.pointers.filter((p) => !p.dangling).length >= 3 &&
      snap.frames.length > 0);
    if (idx < 0) idx = trace.findIndex((snap) =>
      snap.heap.some((obj) => obj.alive && obj.cells.some((cell) => !cell.raw)) &&
      snap.pointers.filter((p) => !p.dangling).length >= 3 &&
      snap.frames.length > 0);
    if (idx < 0) idx = trace.findIndex((snap) => snap.pointers.some((p) => p.dangling));
    if (idx < 0) idx = trace.findIndex((snap) => snap.frames.length >= 3);
    if (idx < 0) idx = trace.findIndex((snap) => snap.frames.some((f) => f.vars.length >= 3));
    if (idx < 0) idx = trace.findIndex((snap) => snap.frames.some((f) => f.vars.length >= 2));
    if (idx < 0) idx = trace.findIndex((snap) => snap.frames.some((f) => f.vars.length >= 1));
    if (idx < 0) idx = trace.findIndex((snap) => snap.frames.length > 0);
    if (idx < 0) idx = Math.min(2, trace.length - 1);
    return idx;
  }

  function goTo(index) {
    if (!state.trace.length) return;
    const bounded = Math.max(0, Math.min(state.trace.length - 1, index));
    if (bounded === state.index && !state.previewIndex) return;
    state.index = bounded;
    state.previewIndex = null;
    render();
  }

  function stopPlayback() {
    if (state.timer) {
      clearInterval(state.timer);
      state.timer = null;
    }
    state.playing = false;
    state.autoResumeOnInput = false;
    els.playBtn.classList.remove("is-playing");
    els.playIcon.textContent = "▶";
    updateStatus();
  }

  function togglePlayback() {
    if (!state.trace.length) return;
    if (state.pendingInput && state.index >= state.trace.length - 1) return;
    if (state.playing) {
      stopPlayback();
      return;
    }
    if (state.index >= state.trace.length - 1) {
      state.index = 0;
      state.previewIndex = null;
      render();
    }
    state.playing = true;
    state.previewIndex = null;
    els.playBtn.classList.add("is-playing");
    els.playIcon.textContent = "❚❚";
    updateStatus();
    state.timer = setInterval(() => {
      if (state.index >= state.trace.length - 1) {
        stopPlayback();
        return;
      }
      state.index++;
      render();
      if (state.index >= state.trace.length - 1) {
        const wasPlaying = state.playing;
        const awaitingInput = !!state.pendingInput;
        stopPlayback();
        if (wasPlaying && awaitingInput) state.autoResumeOnInput = true;
      }
    }, 620);
  }

  function updateStatus() {
    els.statusPill.classList.remove("is-dirty", "is-error", "is-playing", "is-waiting");
    let text = "已就绪";
    if (state.pendingInput && state.index === state.trace.length - 1) {
      text = "等待标准输入";
      els.statusPill.classList.add("is-waiting");
    } else if (state.empty && !state.dirty) {
      text = "空白文件";
    } else if (state.dirty) {
      text = "代码已修改";
      els.statusPill.classList.add("is-dirty");
    } else if (state.playing) {
      text = "正在播放";
      els.statusPill.classList.add("is-playing");
    } else if (state.error) {
      text = state.trace.length ? "运行出错" : "解析错误";
      els.statusPill.classList.add("is-error");
    } else if (state.previewIndex === state.index && state.index > 0) {
      text = "示例关键帧";
    }
    els.statusText.textContent = text;
  }

  /* ------------------------------------------------------------------ */
  /* Main render                                                        */
  /* ------------------------------------------------------------------ */

  function render() {
    const snapshot = state.trace[state.index];
    if (!snapshot) {
      renderNoTrace();
      return;
    }

    updateEditorActiveLine();
    renderStep(snapshot);
    renderConsole(snapshot);
    updateStdinUI(snapshot);
    renderMemory(snapshot);
    updateControls();
    updateStatus();
  }

  function renderNoTrace() {
    const line = (state.error && state.error.line) || 1;
    const empty = state.empty && !state.error;
    els.stepMessage.textContent = state.error
      ? state.error.message
      : empty
        ? "空白文件 · 从右上角打开示例，或直接输入代码"
        : "还没有可执行的内存快照";
    els.stepLine.textContent = `L${line}`;
    els.stepCode.textContent = empty ? "" : sourceLine(line);
    els.stepIndex.textContent = "00";
    els.stepNow.textContent = "0";
    els.stepTotal.textContent = "0";
    els.stepKind.textContent = state.error ? "ERROR" : empty ? "EMPTY" : "IDLE";
    els.stepKind.className = "step-kind" + (state.error ? " kind-error" : "");
    els.callStack.textContent = "";
    els.scrubber.max = "0";
    els.scrubber.value = "0";
    els.errorStrip.hidden = !state.error;
    if (state.error) els.errorText.textContent = `${state.error.message}${state.error.line ? `（第 ${state.error.line} 行）` : ""}`;
    els.memoryStage.style.width = "100%";
    els.memoryStage.style.height = "100%";
    clearMemoryLayers();
    state.frameElements = new Map();
    state.returnBlockElements = new Map();
    state.pointerArrows = new Map();
    state.returnIds = new Set();
    state.lastRenderedTrace = null;
    els.stageEmpty.hidden = false;
    els.stageEmpty.querySelector("div:last-child").textContent = state.error
      ? `代码没有运行：${state.error.message}`
      : empty
        ? "空白文件：打开一个示例，或开始输入 C 代码"
        : "输入代码并运行，内存分布会出现在这里";
    els.consoleOutput.innerHTML = "";
    const muted = document.createElement("span");
    muted.className = "console-muted";
    muted.textContent = state.error
      ? "编译/解析失败，暂无输出"
      : empty
        ? "运行后这里会显示程序输出"
        : "（暂无输出）";
    els.consoleOutput.appendChild(muted);
    els.consoleMeta.textContent = "stdout";
    updateStdinUI(null);
    updateEditorActiveLine();
    updateControls();
    updateStatus();
  }

  function renderStep(snapshot) {
    els.stepIndex.textContent = String(state.index + 1).padStart(2, "0");
    els.stepMessage.textContent = snapshot.message;
    els.stepLine.textContent = `L${snapshot.line}`;
    els.stepCode.textContent = sourceLine(snapshot.line);
    els.stepNow.textContent = String(state.index + 1);
    els.stepTotal.textContent = String(state.trace.length);
    els.scrubber.max = String(Math.max(0, state.trace.length - 1));
    els.scrubber.value = String(state.index);

    const label = KIND_LABELS[snapshot.kind] || snapshot.kind.toUpperCase();
    els.stepKind.textContent = label;
    els.stepKind.className = `step-kind kind-${snapshot.kind}`;

    els.callStack.innerHTML = "";
    const stack = snapshot.callStack || [];
    stack.slice(-4).forEach((frame, i) => {
      const chip = document.createElement("span");
      chip.className = "frame-chip" + (i === stack.slice(-4).length - 1 ? " is-top" : "");
      chip.textContent = `${frame.name}()`;
      chip.title = `调用帧 #${frame.depth + 1}`;
      els.callStack.appendChild(chip);
    });

    const error = snapshot.error || (state.error && state.index === state.trace.length - 1 ? state.error : null);
    els.errorStrip.hidden = !error;
    if (error) {
      els.errorText.textContent = `${error.message}${error.line ? `（第 ${error.line} 行）` : ""}`;
    }
  }

  function sourceLine(line) {
    const text = els.code.value.split("\n")[Math.max(0, line - 1)] || "";
    return text.trim();
  }

  function renderConsole(snapshot) {
    const output = snapshot.output || "";
    const waiting = !!(state.pendingInput && state.index === state.trace.length - 1);
    els.consoleOutput.innerHTML = "";
    const prompt = document.createElement("span");
    prompt.className = "console-prompt";
    prompt.textContent = "$ ./a.out";
    els.consoleOutput.appendChild(prompt);
    if (!output) {
      const muted = document.createElement("span");
      muted.className = "console-muted";
      muted.textContent = "（暂无输出）";
      els.consoleOutput.appendChild(muted);
    } else {
      const text = document.createTextNode(output);
      els.consoleOutput.appendChild(text);
    }
    if (snapshot.error) {
      const err = document.createElement("span");
      err.className = "console-error";
      err.textContent = `\n[runtime] ${snapshot.error.message}`;
      els.consoleOutput.appendChild(err);
    }
    if (waiting) {
      const hint = document.createElement("span");
      hint.className = "console-stdin-wait";
      hint.textContent = `\n[stdin] ${stdinInputLabel(state.pendingInput)} 等待输入…`;
      els.consoleOutput.appendChild(hint);
    }
    els.consoleMeta.textContent = output ? `${output.length} chars · stdout` : "stdout";
    if (waiting || output.length !== state.lastConsoleLength) {
      els.consoleOutput.scrollTop = els.consoleOutput.scrollHeight;
      state.lastConsoleLength = output.length;
    }
  }

  function updateControls() {
    const has = state.trace.length > 0;
    const last = state.trace.length - 1;
    els.firstBtn.disabled = !has || state.index <= 0;
    els.prevBtn.disabled = !has || state.index <= 0;
    els.nextBtn.disabled = !has || state.index >= last;
    els.lastBtn.disabled = !has || state.index >= last;
    els.playBtn.disabled = !has || state.trace.length <= 1 ||
      (!!state.pendingInput && state.index >= state.trace.length - 1);
    els.scrubber.disabled = !has;
    els.scrubber.max = String(Math.max(0, last));
    els.scrubber.value = String(has ? state.index : 0);
    els.stepNow.textContent = String(has ? state.index + 1 : 0);
    els.stepTotal.textContent = String(has ? state.trace.length : 0);
  }

  /* ------------------------------------------------------------------ */
  /* Memory layout                                                      */
  /* ------------------------------------------------------------------ */

  function renderMemory(snapshot) {
    const oldScrollTop = els.memoryScroll.scrollTop;
    const previousBlocks = new Map(state.blockRects);
    const previousFrames = new Map(state.frameElements);
    const previousReturnBlocks = new Map(state.returnBlockElements);
    const previousReturnIds = new Set(state.returnIds);
    const sameTrace = state.lastRenderedTrace === state.trace;
    clearMemoryLayers();
    els.stageEmpty.hidden = true;
    state.blockRects.clear();
    state.frameElements = new Map();
    state.returnBlockElements = new Map();

    const currentObjectIds = new Set();
    for (const obj of snapshot.static) currentObjectIds.add(obj.id);
    for (const frame of snapshot.frames) for (const obj of frame.vars) currentObjectIds.add(obj.id);
    for (const obj of snapshot.ghost) currentObjectIds.add(obj.id);
    for (const obj of snapshot.heap) currentObjectIds.add(obj.id);
    state.enteringBlockIds = new Set(
      Array.from(currentObjectIds).filter((id) => !previousBlocks.has(id)),
    );
    state.enteringFrameIds = new Set(
      snapshot.frames.filter((frame) => !previousFrames.has(frame.id)).map((frame) => frame.id),
    );

    const pointerCount = snapshot.pointers.length;
    const corridorW = Math.max(LAYOUT.minCorridor, 24 + Math.max(1, pointerCount) * 4.5);
    const baseWidth = LAYOUT.padX * 2 + LAYOUT.staticW + LAYOUT.stackW + LAYOUT.heapW + corridorW * 2;
    const available = Math.max(0, els.memoryScroll.clientWidth - 12);
    const stageWidth = Math.max(baseWidth, available);
    const extraX = Math.max(0, (stageWidth - baseWidth) / 2);
    const staticX = LAYOUT.padX + extraX;
    const c1x = staticX + LAYOUT.staticW;
    const stackX = c1x + corridorW;
    const c2x = stackX + LAYOUT.stackW;
    const heapX = c2x + corridorW;

    const objectRegion = new Map();
    for (const obj of snapshot.static) objectRegion.set(obj.id, "static");
    for (const frame of snapshot.frames) for (const obj of frame.vars) objectRegion.set(obj.id, "stack");
    for (const obj of snapshot.heap) objectRegion.set(obj.id, "heap");
    for (const obj of snapshot.ghost) objectRegion.set(obj.id, "ghost");

    let crossCount = 0;
    for (const pointer of snapshot.pointers) {
      const sr = objectRegion.get(pointer.source.objectId);
      const tr = normalizeRegion(pointer.target && pointer.target.region);
      if ((sr === "static" && tr === "heap") || (sr === "heap" && tr === "static")) crossCount++;
    }
    const topBand = Math.max(LAYOUT.topBase, 10 + crossCount * 6 + (crossCount ? 8 : 0));
    const regionTop = topBand;
    const contentTop = regionTop + LAYOUT.contentOffset;

    // Build display info and metrics.
    const staticInfos = snapshot.static.map((obj) => ({ obj, info: getDisplayInfo(obj, snapshot), region: "static" }));
    const heapInfos = snapshot.heap.map((obj) => ({ obj, info: getDisplayInfo(obj, snapshot), region: "heap" }));
    const returnsByFrame = new Map();
    for (const item of snapshot.returnValues || []) {
      let frameId = item.callerFrameId;
      if (frameId == null) {
        for (let i = snapshot.frames.length - 1; i >= 0; i--) {
          if (snapshot.frames[i].name === item.caller) {
            frameId = snapshot.frames[i].id;
            break;
          }
        }
      }
      if (frameId == null) continue;
      if (!returnsByFrame.has(frameId)) returnsByFrame.set(frameId, []);
      returnsByFrame.get(frameId).push(item);
    }
    const currentReturnKeys = new Set();
    for (const items of returnsByFrame.values()) currentReturnKeys.add(returnBlockKey(items));
    state.enteringReturnKeys = new Set(
      Array.from(currentReturnKeys).filter((key) => !previousReturnBlocks.has(key)),
    );
    state.newReturnIds = new Set(
      (snapshot.returnValues || [])
        .filter((item) => !previousReturnIds.has(item.id))
        .map((item) => item.id),
    );
    const frameInfos = snapshot.frames.map((frame) => ({
      frame,
      vars: frame.vars.map((obj) => ({ obj, info: getDisplayInfo(obj, snapshot), region: "stack" })),
      returnValues: returnsByFrame.get(frame.id) || [],
    }));
    const ghostInfos = snapshot.ghost.map((obj) => ({ obj, info: getDisplayInfo(obj, snapshot), region: "ghost" }));

    const staticHeight = stackHeight(staticInfos, LAYOUT.blockGap);
    const heapHeight = stackHeight(heapInfos, LAYOUT.blockGap);
    const frameGroups = frameInfos.map((group) => {
      const varsHeight = stackHeight(group.vars, LAYOUT.varGap);
      const returnsHeight = group.returnValues.length
        ? returnBlockHeight(group.returnValues.length)
        : 0;
      return {
        ...group,
        varsHeight,
        returnsHeight,
        height: 34 + returnsHeight + (returnsHeight ? LAYOUT.returnGap : 0) + varsHeight + 8,
      };
    });
    const frameTotal = frameGroups.length
      ? frameGroups.reduce((sum, g) => sum + g.height, 0) + LAYOUT.frameGap * (frameGroups.length - 1)
      : 0;
    const ghostHeight = ghostInfos.length
      ? 32 + stackHeight(ghostInfos, LAYOUT.varGap) + 8
      : 0;
    const stackTotal = frameTotal + (ghostHeight ? (frameTotal ? LAYOUT.frameGap : 0) + ghostHeight : 0);
    const viewportHeight = els.memoryScroll.clientHeight || 0;
    const contentHeight = Math.max(
      LAYOUT.minContentH,
      staticHeight,
      heapHeight,
      stackTotal,
      viewportHeight - contentTop - LAYOUT.stageBottom,
    );
    const stageHeight = contentTop + contentHeight + LAYOUT.stageBottom;
    const regionHeight = stageHeight - regionTop - 14;

    els.memoryStage.style.width = `${stageWidth}px`;
    els.memoryStage.style.height = `${stageHeight}px`;
    els.memoryStage.style.minWidth = "100%";
    els.arrowLayer.setAttribute("width", String(stageWidth));
    els.arrowLayer.setAttribute("height", String(stageHeight));
    els.arrowLayer.setAttribute("viewBox", `0 0 ${stageWidth} ${stageHeight}`);

    // Regions
    renderRegions({
      staticX,
      stackX,
      heapX,
      regionTop,
      regionHeight,
      staticCount: snapshot.static.length,
      frameCount: snapshot.frames.length,
      heapCount: snapshot.heap.length,
      staticEmpty: snapshot.static.length === 0,
      stackEmpty: snapshot.frames.length === 0 && snapshot.ghost.length === 0,
      heapEmpty: snapshot.heap.length === 0,
    });

    // Static and heap blocks
    let staticY = contentTop;
    for (const item of staticInfos) {
      const rect = {
        x: staticX + 8,
        y: staticY,
        w: LAYOUT.staticW - 16,
        h: blockHeight(item.info),
      };
      addBlock(item, rect);
      staticY += rect.h + LAYOUT.blockGap;
    }

    let heapY = contentTop;
    for (const item of heapInfos) {
      const rect = {
        x: heapX + 8,
        y: heapY,
        w: LAYOUT.heapW - 16,
        h: blockHeight(item.info),
      };
      addBlock(item, rect);
      heapY += rect.h + LAYOUT.blockGap;
    }

    // Stack frames, bottom-up
    const stackBottom = contentTop + contentHeight;
    let cursor = stackBottom;
    frameGroups.forEach((group, frameIndex) => {
      const bottom = cursor;
      const top = bottom - group.height;
      const boxRect = {
        x: stackX + 18,
        y: top,
        w: LAYOUT.stackW - 36,
        h: group.height,
      };
      const isCurrent = frameIndex === frameGroups.length - 1;
      const frameBox = document.createElement("div");
      frameBox.className = "frame-box" + (isCurrent ? " is-current" : "") +
        (state.enteringFrameIds.has(group.frame.id) ? " is-entering" : "");
      setRect(frameBox, boxRect);
      const pill = document.createElement("div");
      pill.className = "frame-pill" + (isCurrent ? " is-current" : "");
      const depth = document.createElement("span");
      depth.className = "depth";
      depth.textContent = `#${group.frame.depth + 1}`;
      pill.appendChild(depth);
      const name = document.createElement("span");
      name.textContent = `${group.frame.name}()`;
      pill.appendChild(name);
      frameBox.appendChild(pill);
      els.framesLayer.appendChild(frameBox);
      state.frameElements.set(group.frame.id, frameBox);

      let varBottom = bottom - 34;
      for (const item of group.vars) {
        const h = blockHeight(item.info);
        const rect = {
          x: stackX + 36,
          y: varBottom - h,
          w: LAYOUT.stackW - 72,
          h,
        };
        addBlock(item, rect);
        varBottom = rect.y - LAYOUT.varGap;
      }
      if (group.returnValues.length) {
        addReturnBlock(group.returnValues, {
          x: stackX + 36,
          y: top + 8,
          w: LAYOUT.stackW - 72,
          h: group.returnsHeight,
        });
      }
      cursor = top - LAYOUT.frameGap;
    });

    // Ghosts above the live frames
    if (ghostInfos.length) {
      const bottom = cursor;
      const top = bottom - ghostHeight;
      const boxRect = {
        x: stackX + 18,
        y: top,
        w: LAYOUT.stackW - 36,
        h: ghostHeight,
      };
      const frameBox = document.createElement("div");
      frameBox.className = "frame-box is-ghost";
      setRect(frameBox, boxRect);
      const pill = document.createElement("div");
      pill.className = "frame-pill";
      const tag = document.createElement("span");
      tag.className = "ghost-tag";
      tag.textContent = "DEAD";
      pill.appendChild(tag);
      const name = document.createElement("span");
      name.textContent = "已失效的栈目标";
      pill.appendChild(name);
      frameBox.appendChild(pill);
      els.framesLayer.appendChild(frameBox);

      let ghostBottom = bottom - 32;
      for (const item of ghostInfos) {
        const h = blockHeight(item.info);
        const rect = {
          x: stackX + 36,
          y: ghostBottom - h,
          w: LAYOUT.stackW - 72,
          h,
        };
        addBlock(item, rect);
        ghostBottom = rect.y - LAYOUT.varGap;
      }
    }

    drawArrows(snapshot, {
      staticX,
      c1x,
      stackX,
      c2x,
      heapX,
      corridorW,
      topBand,
      stageWidth,
      stageHeight,
      sameTrace,
    });

    if (sameTrace) {
      animateExits(previousBlocks, previousFrames, previousReturnBlocks);
    }
    state.returnIds = new Set((snapshot.returnValues || []).map((item) => item.id));
    state.lastRenderedTrace = state.trace;
    els.memoryScroll.scrollTop = oldScrollTop;
  }

  function normalizeRegion(region) {
    if (region === "string") return "static";
    if (region === "ghost") return "ghost";
    return region;
  }

  function stackHeight(items, gap) {
    if (!items.length) return 0;
    return items.reduce((sum, item) => sum + blockHeight(item.info), 0) + gap * (items.length - 1);
  }

  function blockHeight(info) {
    return LAYOUT.blockHeader + LAYOUT.rowTop + info.rows.length * LAYOUT.rowH + LAYOUT.blockBottom +
      (info.more ? LAYOUT.moreH : 0);
  }

  function returnBlockHeight(count) {
    return LAYOUT.returnHeader + count * LAYOUT.returnRowH + LAYOUT.returnPad;
  }

  function getDisplayInfo(obj, snapshot) {
    if (obj.isCharArray && obj.stringValue != null) {
      return {
        rows: [{
          offset: 0,
          label: "内容",
          valueText: JSON.stringify(obj.stringValue),
          typeLabel: obj.typeLabel,
          isPointer: false,
          pointerColor: null,
          pointerKey: null,
          raw: false,
          string: true,
        }],
        more: null,
        charPreview: true,
      };
    }

    if (!obj.cells.length) {
      return {
        rows: [{
          offset: 0,
          label: "未写入",
          valueText: "—",
          typeLabel: obj.typeLabel,
          isPointer: false,
          pointerColor: null,
          pointerKey: null,
          raw: true,
        }],
        more: null,
        charPreview: false,
      };
    }

    if (obj.isScalarArray) {
      return getArrayDisplayInfo(obj, snapshot);
    }

    const rows = obj.cells.slice(0, LAYOUT.maxRows);
    const more = obj.cells.length > LAYOUT.maxRows
      ? `+${obj.cells.length - LAYOUT.maxRows} 个槽`
      : null;
    return { rows, more, charPreview: false };
  }

  function getArrayDisplayInfo(obj, snapshot) {
    const cells = obj.cells;
    if (cells.length <= 6) {
      return { rows: cells.slice(), more: null, charPreview: false };
    }

    const n = cells.length;
    const focusOffsets = new Set();
    for (const pointer of snapshot.pointers) {
      if (pointer.source.objectId === obj.id) {
        focusOffsets.add(pointer.source.offset);
      }
      if (pointer.target && pointer.target.objectId === obj.id) {
        focusOffsets.add(pointer.target.offset);
      }
    }

    const focusIndices = [];
    for (let i = 0; i < n; i++) {
      if (focusOffsets.has(cells[i].offset)) focusIndices.push(i);
    }

    const visible = new Set();
    for (const i of [0, 1, 2, n - 3, n - 2, n - 1]) {
      if (i >= 0 && i < n) visible.add(i);
    }
    if (focusIndices.length) {
      for (const i of focusIndices) {
        for (const j of [i - 1, i, i + 1]) {
          if (j >= 0 && j < n) visible.add(j);
        }
      }
    }

    const rows = [];
    let previous = -1;
    for (const index of Array.from(visible).sort((a, b) => a - b)) {
      if (index > previous + 1) {
        rows.push({
          offset: null,
          label: "…",
          valueText: `隐藏 ${index - previous - 1} 项`,
          ellipsis: true,
          hiddenCount: index - previous - 1,
        });
      }
      rows.push(cells[index]);
      previous = index;
    }
    if (previous < n - 1) {
      rows.push({
        offset: null,
        label: "…",
        valueText: `隐藏 ${n - 1 - previous} 项`,
        ellipsis: true,
        hiddenCount: n - 1 - previous,
      });
    }
    return { rows, more: null, charPreview: false };
  }

  function rowIndexForOffset(info, offset) {
    if (info.charPreview) return 0;
    for (let i = 0; i < info.rows.length; i++) {
      if (info.rows[i].offset === offset) return i;
    }
    return null;
  }

  function rowY(rect, info, offset) {
    const idx = rowIndexForOffset(info, offset);
    if (idx == null) return rect.y + rect.h / 2;
    return rect.y + LAYOUT.blockHeader + LAYOUT.rowTop + idx * LAYOUT.rowH + LAYOUT.rowCenter;
  }

  function renderRegions(cfg) {
    const defs = [
      {
        cls: "region-static",
        x: cfg.staticX,
        kicker: "STATIC",
        title: "静态 / 全局",
        count: cfg.staticCount,
        empty: cfg.staticEmpty,
        text: "全局变量与 static 变量\n会在这里常驻",
      },
      {
        cls: "region-stack",
        x: cfg.stackX,
        kicker: "STACK",
        title: "栈内存",
        count: cfg.frameCount,
        empty: cfg.stackEmpty,
        text: "函数调用时建立栈帧\n局部变量从下往上排列",
      },
      {
        cls: "region-heap",
        x: cfg.heapX,
        kicker: "HEAP",
        title: "堆内存",
        count: cfg.heapCount,
        empty: cfg.heapEmpty,
        text: "malloc / calloc\n分配的内存块",
      },
    ];

    for (const def of defs) {
      const region = document.createElement("div");
      region.className = `memory-region ${def.cls}`;
      region.style.left = `${def.x}px`;
      region.style.top = `${cfg.regionTop}px`;
      region.style.width = `${def.cls === "region-stack" ? LAYOUT.stackW : def.cls === "region-static" ? LAYOUT.staticW : LAYOUT.heapW}px`;
      region.style.height = `${cfg.regionHeight}px`;

      const head = document.createElement("div");
      head.className = "region-head";
      const kicker = document.createElement("span");
      kicker.className = "region-kicker";
      kicker.textContent = def.kicker;
      const title = document.createElement("span");
      title.className = "region-title";
      title.textContent = def.title;
      const count = document.createElement("span");
      count.className = "region-count";
      count.textContent = String(def.count);
      head.append(kicker, title, count);
      region.appendChild(head);

      if (def.empty) {
        const empty = document.createElement("div");
        empty.className = "region-empty";
        empty.textContent = def.text;
        region.appendChild(empty);
      }

      els.regionsLayer.appendChild(region);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Blocks                                                             */
  /* ------------------------------------------------------------------ */

  function returnBlockKey(items) {
    const first = items[0];
    return `${first.callerFrameId ?? first.caller ?? "?"}:${first.id ?? first.label}`;
  }

  function addReturnBlock(items, rect) {
    const key = returnBlockKey(items);
    const block = document.createElement("div");
    block.className = "return-block";
    block.dataset.frame = String(items[0].callerFrameId || "");
    block.dataset.returnKey = key;
    const blockIsNew = state.enteringReturnKeys.has(key);
    if (blockIsNew) block.classList.add("is-entering");
    block.title = `返回值会保留到 ${items[0].caller}() 中调用它的语句结束`;
    setRect(block, rect);

    const head = document.createElement("div");
    head.className = "return-block-head";
    const badge = document.createElement("span");
    badge.className = "return-badge";
    badge.textContent = "RETURN";
    const title = document.createElement("span");
    title.className = "return-title";
    title.textContent = "返回值";
    const types = Array.from(new Set(items.map((item) => item.typeLabel)));
    const type = document.createElement("span");
    type.className = "return-type";
    type.textContent = types.length === 1 ? types[0] : "多种";
    head.append(badge, title, type);
    if (items.length > 1) {
      const count = document.createElement("span");
      count.className = "return-count";
      count.textContent = `${items.length} 个`;
      head.appendChild(count);
    }

    const body = document.createElement("div");
    body.className = "return-block-body";
    for (const item of items) {
      const row = document.createElement("div");
      row.className = "return-row";
      if (!blockIsNew && state.newReturnIds.has(item.id)) row.classList.add("is-entering");
      row.title = `${item.caller}() 调用 · L${item.callLine} · ${item.typeLabel} · 保留到这条语句结束`;
      const name = document.createElement("span");
      name.className = "return-row-name";
      name.textContent = item.label;
      const value = document.createElement("strong");
      value.className = "return-row-value";
      value.textContent = item.valueText;
      row.append(name, value);
      body.appendChild(row);
    }

    block.append(head, body);
    els.blocksLayer.appendChild(block);
    state.returnBlockElements.set(key, block);
  }

  function addBlock(item, rect) {
    const { obj, info, region } = item;
    const snapshot = state.trace[state.index];
    const danglingSources = new Set(
      snapshot.pointers.filter((p) => p.dangling).map((p) => p.source.objectId),
    );
    const targetOffsets = new Set(
      snapshot.pointers
        .filter((p) => p.target && p.target.objectId === obj.id)
        .map((p) => p.target.offset),
    );
    const pointerByKey = new Map(snapshot.pointers.map((p) => [p.key, p]));
    const accent = blockAccent(obj, region);

    const block = document.createElement("div");
    block.className = `mem-block kind-${region}`;
    if (obj.kind === "ghost") block.classList.add("kind-ghost");
    if (obj.kind === "string") block.classList.add("is-string");
    if (!obj.alive) block.classList.add("is-freed");
    if (danglingSources.has(obj.id)) block.classList.add("has-dangling");
    if (targetOffsets.size) block.classList.add("is-target");
    if (snapshot.focus.includes(obj.id)) block.classList.add("is-focus");
    if (state.enteringBlockIds.has(obj.id)) block.classList.add("is-entering");
    block.style.setProperty("--accent", accent);
    setRect(block, rect);
    block.dataset.objectId = String(obj.id);
    block.title = `${obj.displayName} · ${obj.typeLabel} · ${obj.addrText} · ${obj.size} 字节${obj.alive ? "" : ` · ${obj.freedReason || "已失效"}`}`;

    const head = document.createElement("div");
    head.className = "block-head";
    const name = document.createElement("span");
    name.className = "block-name";
    name.textContent = obj.kind === "ghost" ? obj.name : obj.displayName;
    const type = document.createElement("span");
    type.className = "block-type";
    type.textContent = obj.typeLabel;
    head.append(name, type);

    if (!obj.alive) {
      const badge = document.createElement("span");
      badge.className = "block-badge";
      badge.textContent = obj.kind === "heap" ? "FREE" : "DEAD";
      head.appendChild(badge);
    }
    const addr = document.createElement("span");
    addr.className = "block-addr";
    addr.textContent = obj.addrText;
    head.appendChild(addr);
    block.appendChild(head);

    const body = document.createElement("div");
    body.className = "block-body";
    for (const row of info.rows) {
      if (row.ellipsis) {
        const ellipsis = document.createElement("div");
        ellipsis.className = "mem-row row-ellipsis";
        ellipsis.textContent = `⋯ 隐藏 ${row.hiddenCount} 项 ⋯`;
        body.appendChild(ellipsis);
        continue;
      }
      const pointer = row.pointerKey ? pointerByKey.get(row.pointerKey) : null;
      const rowEl = document.createElement("div");
      rowEl.className = "mem-row";
      if (targetOffsets.has(row.offset)) rowEl.classList.add("is-target-row");
      rowEl.title = `${row.label}: ${row.valueText}${row.typeLabel ? ` · ${row.typeLabel}` : ""}`;

      const label = document.createElement("span");
      label.className = "row-label";
      label.textContent = row.label;
      const value = document.createElement("span");
      value.className = "row-value";
      if (row.string) value.classList.add("string-preview");
      if (row.isPointer) value.classList.add("is-pointer");
      if (row.valueText === "NULL") value.classList.add("is-null");
      if (row.raw) value.classList.add("is-raw");
      if (pointer && pointer.dangling) value.classList.add("is-dangling");
      value.textContent = row.valueText;
      if (row.pointerColor) value.style.color = row.pointerColor;
      rowEl.append(label, value);

      if (row.isPointer && row.pointerColor) {
        const dot = document.createElement("i");
        dot.className = "ptr-dot";
        dot.style.background = row.pointerColor;
        dot.style.color = row.pointerColor;
        dot.title = pointer ? pointer.valueText : "指针";
        rowEl.appendChild(dot);
      }
      body.appendChild(rowEl);
    }
    if (info.more) {
      const more = document.createElement("div");
      more.className = "row-more";
      more.textContent = info.more;
      body.appendChild(more);
    }
    block.appendChild(body);

    block.addEventListener("click", () => {
      block.classList.toggle("is-selected");
    });

    els.blocksLayer.appendChild(block);
    state.blockRects.set(obj.id, {
      rect, info, region, obj, element: block,
    });
  }

  function blockAccent(obj, region) {
    if (!obj.alive || region === "ghost") return "#dc2626";
    return obj.accentColor || "#2563eb";
  }

  function setRect(el, rect) {
    el.style.left = `${rect.x}px`;
    el.style.top = `${rect.y}px`;
    el.style.width = `${rect.w}px`;
    el.style.height = `${rect.h}px`;
  }

  /* ------------------------------------------------------------------ */
  /* Arrows                                                             */
  /* ------------------------------------------------------------------ */

  function drawArrows(snapshot, cfg) {
    while (els.arrowLayer.firstChild) els.arrowLayer.removeChild(els.arrowLayer.firstChild);
    const previousArrows = cfg.sameTrace ? new Map(state.pointerArrows) : new Map();
    const nextArrows = new Map();
    const routes = [];
    let crossIndex = 0;

    for (const pointer of snapshot.pointers) {
      const sourceRec = state.blockRects.get(pointer.source.objectId);
      const targetRec = pointer.target ? state.blockRects.get(pointer.target.objectId) : null;
      if (!sourceRec || !targetRec) continue;

      const sourceRegion = normalizeRegion(sourceRec.region);
      const targetRegion = normalizeRegion(targetRec.region);
      if (!sourceRegion || !targetRegion) continue;

      const route = chooseRoute(sourceRegion, targetRegion);
      if (!route) continue;
      const sourceSide = sourceSideFor(sourceRegion, route);
      const targetSide = targetSideFor(targetRegion, route);
      const sx = sourceRec.rect.x + (sourceSide === "right" ? sourceRec.rect.w : 0);
      const sy = rowY(sourceRec.rect, sourceRec.info, pointer.source.offset);
      const tx = targetRec.rect.x + (targetSide === "right" ? targetRec.rect.w : 0);
      const ty = targetRegion === "heap" && pointer.target.offset === 0
        ? targetRec.rect.y + 13
        : rowY(targetRec.rect, targetRec.info, pointer.target.offset);

      const item = {
        pointer,
        sourceRec,
        targetRec,
        sourceRegion,
        targetRegion,
        route,
        sourceSide,
        targetSide,
        sx,
        sy,
        tx,
        baseTy: ty,
        ty,
        cross: route === "cross" ? crossIndex++ : -1,
      };
      routes.push(item);
    }

    distributeTargetRows(routes);

    for (const item of routes) {
      const lane = laneOffset(item.pointer.index, snapshot.pointers.length, cfg.corridorW);
      const lane1 = cfg.c1x + lane;
      const lane2 = cfg.c2x + lane;
      const topY = 7 + (item.cross >= 0 ? item.cross : 0) * 6;
      let points;

      if (item.route === "cross") {
        if (item.sourceRegion === "static") {
          points = [
            [item.sx, item.sy], [lane1, item.sy], [lane1, topY],
            [lane2, topY], [lane2, item.ty], [item.tx, item.ty],
          ];
        } else {
          points = [
            [item.sx, item.sy], [lane2, item.sy], [lane2, topY],
            [lane1, topY], [lane1, item.ty], [item.tx, item.ty],
          ];
        }
      } else if (item.route === "C1") {
        points = [[item.sx, item.sy], [lane1, item.sy], [lane1, item.ty], [item.tx, item.ty]];
      } else {
        points = [[item.sx, item.sy], [lane2, item.sy], [lane2, item.ty], [item.tx, item.ty]];
      }

      points = dedupePoints(points);
      let detour = false;
      if (points.length === 3 && Math.abs(item.sy - item.ty) < 1.5 && item.sourceSide === item.targetSide) {
        const roomBelow = item.targetRec.rect.y + item.targetRec.rect.h + 22 < cfg.stageHeight;
        const dy = roomBelow ? 18 : -18;
        points = [
          [item.sx, item.sy], [points[1][0], item.sy],
          [points[1][0], item.sy + dy], [item.tx, item.sy + dy], [item.tx, item.ty],
        ];
        detour = true;
      }

      const previous = previousArrows.get(item.pointer.key);
      let fromPoints = null;
      if (!previous) {
        fromPoints = [points[0].slice(), points[0].slice()];
      } else if (pointerTargetKey(previous.pointer) !== pointerTargetKey(item.pointer)) {
        fromPoints = previous.points;
      }
      const element = drawArrow(item.pointer, points, item.targetSide, detour, fromPoints);
      if (previous && previous.pointer.dangling !== item.pointer.dangling && !prefersReducedMotion()) {
        element.animate(
          [
            { opacity: previous.pointer.dangling ? 0.5 : 1 },
            { opacity: item.pointer.dangling ? 0.5 : 1 },
          ],
          { duration: 220, easing: "ease" },
        );
      }
      nextArrows.set(item.pointer.key, {
        element,
        pointer: item.pointer,
        points,
      });
    }

    for (const [key, record] of previousArrows) {
      if (nextArrows.has(key)) continue;
      const leaving = record.element.cloneNode(true);
      leaving.classList.remove("is-creating", "is-moving");
      leaving.classList.add("is-exiting");
      els.arrowLayer.appendChild(leaving);
      window.setTimeout(() => {
        if (leaving.parentNode === els.arrowLayer) leaving.remove();
      }, 240);
    }
    state.pointerArrows = nextArrows;
  }

  function pointerTargetKey(pointer) {
    return pointer.target ? `${pointer.target.objectId}:${pointer.target.offset}` : "none";
  }

  function chooseRoute(sourceRegion, targetRegion) {
    if (sourceRegion === "static") {
      if (targetRegion === "heap") return "cross";
      return "C1";
    }
    if (sourceRegion === "heap") {
      if (targetRegion === "static") return "cross";
      return "C2";
    }
    if (sourceRegion === "stack" || sourceRegion === "ghost") {
      if (targetRegion === "heap") return "C2";
      return "C1";
    }
    return null;
  }

  function sourceSideFor(region, route) {
    if (region === "static") return "right";
    if (region === "heap") return "left";
    if (region === "stack") return route === "C1" ? "left" : "right";
    return "left";
  }

  function targetSideFor(region, route) {
    if (region === "static") return "right";
    if (region === "heap") return "left";
    if (region === "stack") return route === "C1" ? "left" : "right";
    if (region === "ghost") return route === "C1" ? "left" : "right";
    return "left";
  }

  function laneOffset(index, total, corridorW) {
    const safeTotal = Math.max(1, total);
    const inner = Math.max(16, corridorW - 22);
    const t = (index + 0.5) / safeTotal;
    return 11 + t * inner;
  }

  function distributeTargetRows(routes) {
    const groups = new Map();
    for (const route of routes) {
      const key = `${route.pointer.target.objectId}:${route.targetSide}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(route);
    }
    for (const group of groups.values()) {
      group.sort((a, b) => a.baseTy - b.baseTy);
      const rect = group[0].targetRec.rect;
      const top = rect.y + 12;
      const bottom = rect.y + rect.h - 12;
      const gap = 9;
      let ys = group.map((item) => item.baseTy);
      for (let i = 1; i < ys.length; i++) {
        if (ys[i] < ys[i - 1] + gap) ys[i] = ys[i - 1] + gap;
      }
      if (ys.length && ys[ys.length - 1] > bottom) {
        const shift = ys[ys.length - 1] - bottom;
        ys = ys.map((y) => y - shift);
      }
      if (ys.length && ys[0] < top) {
        const shift = top - ys[0];
        ys = ys.map((y) => Math.min(bottom, y + shift));
      }
      group.forEach((item, i) => { item.ty = ys[i]; });
    }
  }

  function dedupePoints(points) {
    const out = [];
    for (const point of points) {
      const prev = out[out.length - 1];
      if (!prev || Math.abs(prev[0] - point[0]) > 0.01 || Math.abs(prev[1] - point[1]) > 0.01) {
        out.push(point);
      }
    }
    return out;
  }

  function roundedPath(points, radius = 8) {
    if (points.length < 2) return "";
    let d = `M ${fmt(points[0][0])} ${fmt(points[0][1])}`;
    for (let i = 1; i < points.length - 1; i++) {
      const prev = points[i - 1];
      const cur = points[i];
      const next = points[i + 1];
      const d1 = Math.hypot(cur[0] - prev[0], cur[1] - prev[1]);
      const d2 = Math.hypot(next[0] - cur[0], next[1] - cur[1]);
      const r = Math.min(radius, d1 / 2, d2 / 2);
      if (r < 0.8) {
        d += ` L ${fmt(cur[0])} ${fmt(cur[1])}`;
        continue;
      }
      const p1 = [
        cur[0] + (prev[0] - cur[0]) * (r / d1),
        cur[1] + (prev[1] - cur[1]) * (r / d1),
      ];
      const p2 = [
        cur[0] + (next[0] - cur[0]) * (r / d2),
        cur[1] + (next[1] - cur[1]) * (r / d2),
      ];
      d += ` L ${fmt(p1[0])} ${fmt(p1[1])} Q ${fmt(cur[0])} ${fmt(cur[1])} ${fmt(p2[0])} ${fmt(p2[1])}`;
    }
    const last = points[points.length - 1];
    d += ` L ${fmt(last[0])} ${fmt(last[1])}`;
    return d;
  }

  function fmt(n) {
    return Number(n.toFixed(2));
  }

  function drawArrow(pointer, points, targetSide, detour, fromPoints) {
    const g = svgEl("g");
    g.classList.add("ptr-arrow");
    if (pointer.dangling) g.classList.add("is-dangling");
    g.style.color = pointer.color;
    g.dataset.pointer = pointer.key;

    const title = svgEl("title");
    title.textContent = pointer.dangling
      ? `${pointer.name} → ${pointer.target ? pointer.target.label : "未知"} · ${pointer.reason}`
      : `${pointer.name} → ${pointer.target ? pointer.target.label : "未知"} · ${pointer.address}`;
    g.appendChild(title);

    const line = svgEl("path");
    line.setAttribute("class", "ptr-line");
    g.appendChild(line);

    const sourceDot = svgEl("circle");
    sourceDot.setAttribute("class", "ptr-source");
    sourceDot.setAttribute("r", "2.7");
    g.appendChild(sourceDot);

    const ring = svgEl("circle");
    ring.setAttribute("class", "ptr-target-ring");
    ring.setAttribute("r", "3.4");
    g.appendChild(ring);

    const head = svgEl("polygon");
    head.setAttribute("class", "ptr-head");
    g.appendChild(head);
    els.arrowLayer.appendChild(g);

    const parts = { line, sourceDot, ring, head };
    if (fromPoints && !prefersReducedMotion()) {
      const startPoints = resamplePolyline(fromPoints, ARROW_MORPH_POINTS);
      setArrowGeometry(parts, startPoints, targetSide);
      animateArrowMorph(g, parts, startPoints, points, targetSide);
    } else {
      setArrowGeometry(parts, points, targetSide);
    }
    return g;
  }

  function setArrowGeometry(parts, points, targetSide) {
    const { line, sourceDot, ring, head } = parts;
    line.setAttribute("d", roundedPath(points, 7));

    const start = points[0];
    const end = points[points.length - 1];
    sourceDot.setAttribute("cx", String(start[0]));
    sourceDot.setAttribute("cy", String(start[1]));
    ring.setAttribute("cx", String(end[0]));
    ring.setAttribute("cy", String(end[1]));

    const prev = points[points.length - 2] || start;
    let dx = end[0] - prev[0];
    let dy = end[1] - prev[1];
    let len = Math.hypot(dx, dy);
    if (len < 0.001) {
      dx = targetSide === "left" ? 1 : -1;
      dy = 0;
      len = 1;
    }
    const ux = dx / len;
    const uy = dy / len;
    const baseX = end[0] - ux * 8;
    const baseY = end[1] - uy * 8;
    const px = -uy * 4;
    const py = ux * 4;
    head.setAttribute("points", [
      `${fmt(end[0])},${fmt(end[1])}`,
      `${fmt(baseX + px)},${fmt(baseY + py)}`,
      `${fmt(baseX - px)},${fmt(baseY - py)}`,
    ].join(" "));
  }

  function resamplePolyline(points, count) {
    const lengths = [];
    let total = 0;
    for (let i = 1; i < points.length; i++) {
      const length = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
      lengths.push(length);
      total += length;
    }
    if (total < 0.001) {
      return Array.from({ length: count }, () => [points[0][0], points[0][1]]);
    }
    const out = [];
    let segment = 0;
    let segmentStart = 0;
    for (let i = 0; i < count; i++) {
      const target = total * (i / (count - 1));
      while (segment < lengths.length - 1 && target > segmentStart + lengths[segment]) {
        segmentStart += lengths[segment];
        segment++;
      }
      const ratio = lengths[segment] > 0 ? (target - segmentStart) / lengths[segment] : 0;
      const a = points[segment];
      const b = points[segment + 1];
      out.push([
        a[0] + (b[0] - a[0]) * ratio,
        a[1] + (b[1] - a[1]) * ratio,
      ]);
    }
    return out;
  }

  function animateArrowMorph(group, parts, fromPoints, toPoints, targetSide) {
    const start = performance.now();
    const duration = 320;
    const targetPoints = resamplePolyline(toPoints, ARROW_MORPH_POINTS);
    const frame = (now) => {
      if (!group.isConnected || group.classList.contains("is-exiting")) return;
      const t = Math.max(0, Math.min(1, (now - start) / duration));
      if (t >= 1) {
        setArrowGeometry(parts, toPoints, targetSide);
        return;
      }
      const eased = 1 - Math.pow(1 - t, 3);
      const points = fromPoints.map((point, index) => [
        point[0] + (targetPoints[index][0] - point[0]) * eased,
        point[1] + (targetPoints[index][1] - point[1]) * eased,
      ]);
      setArrowGeometry(parts, points, targetSide);
      window.requestAnimationFrame(frame);
    };
    window.requestAnimationFrame(frame);
  }

  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  function svgEl(tag) {
    return document.createElementNS("http://www.w3.org/2000/svg", tag);
  }

  function clearMemoryLayers() {
    els.regionsLayer.innerHTML = "";
    els.framesLayer.innerHTML = "";
    els.blocksLayer.innerHTML = "";
    els.exitLayer.innerHTML = "";
    while (els.arrowLayer.firstChild) els.arrowLayer.removeChild(els.arrowLayer.firstChild);
    state.blockRects.clear();
  }

  function animateExits(previousBlocks, previousFrames, previousReturnBlocks) {
    const leaving = [];
    for (const [frameId, element] of previousFrames) {
      if (!state.frameElements.has(frameId)) leaving.push(element);
    }
    for (const [objId, record] of previousBlocks) {
      if (!state.blockRects.has(objId)) leaving.push(record.element);
    }
    for (const [key, element] of previousReturnBlocks) {
      if (!state.returnBlockElements.has(key)) leaving.push(element);
    }

    for (const element of leaving) {
      element.classList.remove("is-entering");
      element.classList.add("is-exiting");
      element.style.pointerEvents = "none";
      els.exitLayer.appendChild(element);
      window.setTimeout(() => {
        if (element.parentNode === els.exitLayer) element.remove();
      }, 240);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Help                                                               */
  /* ------------------------------------------------------------------ */

  function openHelp() {
    els.helpModal.hidden = false;
  }

  function closeHelp() {
    els.helpModal.hidden = true;
  }

  /* ------------------------------------------------------------------ */
  /* Public test/debug hook                                             */
  /* ------------------------------------------------------------------ */

  window.__CML__ = {
    state,
    goTo,
    run: () => runProgram({ preview: false }),
    getSnapshot: () => state.trace[state.index] || null,
    getSource: () => els.code.value,
    setSource: (code) => {
      els.code.value = code;
      state.dirty = true;
      updateEditor();
      updateDirtyBadge();
      updateStatus();
    },
  };

  init();
})();

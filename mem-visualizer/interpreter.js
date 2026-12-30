(function (root) {
  "use strict";

  /* =========================================================================
   *  C Memory Lab — a tiny, trace-producing C-subset interpreter
   *  No dependencies. Runs in the browser and in Node (for tests).
   * ========================================================================= */

  const VERSION = "1.0.0";

  class CError extends Error {
    constructor(message, line = 0, kind = "error") {
      super(message);
      this.name = "CError";
      this.line = line;
      this.kind = kind;
    }
  }

  class ParseError extends CError {
    constructor(message, line = 0, col = 0) {
      super(message, line, "parse");
      this.name = "ParseError";
      this.col = col;
    }
  }

  /* -----------------------------------------------------------------------
   *  Lexer
   * --------------------------------------------------------------------- */

  const KEYWORDS = new Set([
    "int", "char", "float", "double", "void", "if", "else", "while", "for", "return",
    "break", "continue", "struct", "sizeof", "static", "const", "unsigned",
    "signed", "long", "short", "volatile", "extern",
  ]);

  const MULTI_OPS = [
    "<<=", ">>=", "...", "==", "!=", "<=", ">=", "&&", "||", "++", "--",
    "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "->", "<<", ">>",
  ];

  function isIdentStart(ch) {
    return /[A-Za-z_]/.test(ch);
  }

  function isIdentPart(ch) {
    return /[A-Za-z0-9_]/.test(ch);
  }

  function stripPreprocessor(source) {
    const lines = source.replace(/\r\n?/g, "\n").split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (/^\s*#/.test(lines[i])) lines[i] = ""; // keep line numbers stable
    }
    return lines.join("\n");
  }

  class Lexer {
    constructor(source) {
      this.src = stripPreprocessor(source);
      this.i = 0;
      this.line = 1;
      this.col = 1;
      this.tokens = [];
    }

    peek(offset = 0) {
      const j = this.i + offset;
      return j < this.src.length ? this.src[j] : "";
    }

    advance() {
      const ch = this.src[this.i++];
      if (ch === "\n") {
        this.line++;
        this.col = 1;
      } else {
        this.col++;
      }
      return ch;
    }

    add(type, value, text, line, col, extra) {
      this.tokens.push({ type, value, text, line, col, pos: this.i, ...(extra || {}) });
    }

    readEscape() {
      const ch = this.advance();
      switch (ch) {
        case "n": return "\n";
        case "t": return "\t";
        case "r": return "\r";
        case "b": return "\b";
        case "f": return "\f";
        case "v": return "\v";
        case "a": return "\x07";
        case "0": return "\0";
        case "\\": return "\\";
        case "'": return "'";
        case '"': return '"';
        case "?": return "?";
        case "x": {
          let hex = "";
          while (/[0-9a-fA-F]/.test(this.peek())) hex += this.advance();
          if (!hex) throw new ParseError("非法的十六进制转义", this.line, this.col);
          return String.fromCharCode(parseInt(hex, 16));
        }
        default:
          return ch;
      }
    }

    readString(quote) {
      const line = this.line;
      const col = this.col;
      this.advance(); // opening quote
      let out = "";
      while (this.i < this.src.length && this.peek() !== quote) {
        const ch = this.advance();
        if (ch === "\n") throw new ParseError("字符串或字符常量未闭合", line, col);
        out += ch === "\\" ? this.readEscape() : ch;
      }
      if (this.peek() !== quote) throw new ParseError("字符串或字符常量未闭合", line, col);
      this.advance();
      return out;
    }

    tokenize() {
      while (this.i < this.src.length) {
        const ch = this.peek();

        if (/\s/.test(ch)) {
          this.advance();
          continue;
        }

        // comments
        if (ch === "/" && this.peek(1) === "/") {
          while (this.i < this.src.length && this.peek() !== "\n") this.advance();
          continue;
        }
        if (ch === "/" && this.peek(1) === "*") {
          const line = this.line;
          const col = this.col;
          this.advance();
          this.advance();
          while (this.i < this.src.length && !(this.peek() === "*" && this.peek(1) === "/")) {
            this.advance();
          }
          if (this.i >= this.src.length) throw new ParseError("块注释未闭合", line, col);
          this.advance();
          this.advance();
          continue;
        }

        const line = this.line;
        const col = this.col;

        if (isIdentStart(ch)) {
          let word = "";
          while (isIdentPart(this.peek())) word += this.advance();
          const type = KEYWORDS.has(word) ? "kw" : "id";
          this.add(type, word, word, line, col);
          continue;
        }

        if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(this.peek(1)))) {
          let text = "";
          let value;
          let isFloat = false;
          let isFloat32 = false;
          let isLongLong = false;
          let bigValue = null;
          if (ch === "0" && /[xX]/.test(this.peek(1))) {
            text += this.advance();
            text += this.advance();
            while (/[0-9a-fA-F]/.test(this.peek())) text += this.advance();
            const digits = text.slice(2);
            value = parseInt(digits, 16);
            let suffix = "";
            while (/[uUlL]/.test(this.peek())) {
              suffix += this.peek();
              text += this.advance();
            }
            isLongLong = /ll/i.test(suffix) || value > 2147483647;
            if (isLongLong) bigValue = BigInt(`0x${digits || "0"}`);
          } else {
            if (ch === ".") {
              isFloat = true;
              text += this.advance();
              while (/[0-9]/.test(this.peek())) text += this.advance();
            } else {
              while (/[0-9]/.test(this.peek())) text += this.advance();
              if (this.peek() === ".") {
                isFloat = true;
                text += this.advance();
                while (/[0-9]/.test(this.peek())) text += this.advance();
              }
            }
            if (/[eE]/.test(this.peek())) {
              isFloat = true;
              text += this.advance();
              if (/[+-]/.test(this.peek())) text += this.advance();
              while (/[0-9]/.test(this.peek())) text += this.advance();
            }
            let suffix = "";
            while (/[uUlLfF]/.test(this.peek())) {
              if (/[fF]/.test(this.peek())) {
                isFloat = true;
                isFloat32 = true;
              }
              suffix += this.peek();
              text += this.advance();
            }
            const numericText = text.replace(/[uUlLfF]+$/, "");
            value = isFloat ? Number(numericText) : parseInt(numericText, 10);
            isLongLong = !isFloat && (/ll/i.test(suffix) || value > 2147483647);
            if (isLongLong) bigValue = BigInt(numericText || "0");
          }
          this.add("num", value, text, line, col, { isFloat, isFloat32, isLongLong, bigValue });
          continue;
        }

        if (ch === '"') {
          const text = this.readString('"');
          this.add("str", text, JSON.stringify(text), line, col);
          continue;
        }

        if (ch === "'") {
          const text = this.readString("'");
          if (text.length !== 1) throw new ParseError("字符常量只能包含一个字符", line, col);
          this.add("char", text.charCodeAt(0), "'" + text + "'", line, col);
          continue;
        }

        let matched = null;
        for (const op of MULTI_OPS) {
          if (this.src.startsWith(op, this.i)) {
            matched = op;
            break;
          }
        }
        if (matched) {
          for (let k = 0; k < matched.length; k++) this.advance();
          this.add("op", matched, matched, line, col);
          continue;
        }

        if ("+-*/%&|^!~<>=?:".includes(ch)) {
          this.advance();
          this.add("op", ch, ch, line, col);
          continue;
        }

        if ("(){}[];,.".includes(ch)) {
          this.advance();
          this.add("punc", ch, ch, line, col);
          continue;
        }

        throw new ParseError(`无法识别的字符 “${ch}”`, line, col);
      }

      this.tokens.push({
        type: "eof", value: "<eof>", text: "", line: this.line, col: this.col, pos: this.i,
      });
      return this.tokens;
    }
  }

  /* -----------------------------------------------------------------------
   *  Types
   * --------------------------------------------------------------------- */

  const INT_SIZE = 4;
  const CHAR_SIZE = 1;
  const FLOAT_SIZE = 4;
  const LONG_LONG_SIZE = 8;
  const DOUBLE_SIZE = 8;
  const PTR_SIZE = 8;

  function alignTo(n, a) {
    return Math.ceil(n / a) * a;
  }

  function makeIntType() {
    return { kind: "int", size: INT_SIZE, align: INT_SIZE };
  }

  function makeCharType() {
    return { kind: "char", size: CHAR_SIZE, align: CHAR_SIZE };
  }

  function makeDoubleType() {
    return { kind: "double", size: DOUBLE_SIZE, align: DOUBLE_SIZE };
  }

  function makeFloatType() {
    return { kind: "float", size: FLOAT_SIZE, align: FLOAT_SIZE };
  }

  function makeLongLongType() {
    return { kind: "longlong", size: LONG_LONG_SIZE, align: LONG_LONG_SIZE };
  }

  function makeVoidType() {
    return { kind: "void", size: 0, align: 1 };
  }

  function makePtrType(to) {
    return { kind: "ptr", to, size: PTR_SIZE, align: PTR_SIZE };
  }

  function makeArrayType(of, count) {
    return {
      kind: "array",
      of,
      count,
      size: of.size * count,
      align: of.align,
    };
  }

  function makeStructType(name) {
    return { kind: "struct", name, size: null, align: null };
  }

  function typeLabel(type) {
    if (!type) return "raw";
    switch (type.kind) {
      case "int": return "int";
      case "char": return "char";
      case "double": return "double";
      case "float": return "float";
      case "longlong": return "long long";
      case "void": return "void";
      case "ptr": return typeLabel(type.to) + " *";
      case "array": {
        const dimensions = [];
        let element = type;
        while (element.kind === "array") {
          dimensions.push(element.count == null ? "" : element.count);
          element = element.of;
        }
        return `${typeLabel(element)}${dimensions.map((count) => `[${count}]`).join("")}`;
      }
      case "struct": return `struct ${type.name}`;
      case "func": return `${typeLabel(type.returnType)}(${type.params.map((p) => typeLabel(p.type)).join(", ")})`;
      default: return type.kind;
    }
  }

  function zeroValue(type) {
    if (type.kind === "ptr" || type.kind === "void") return Ptr.null();
    if (type.kind === "int" || type.kind === "char") return 0;
    if (type.kind === "double") return new DoubleValue(0);
    if (type.kind === "float") return new DoubleValue(0);
    if (type.kind === "longlong") return new LongLongValue(0n);
    return null;
  }

  function isAggregate(type) {
    return type && (type.kind === "array" || type.kind === "struct");
  }

  /* -----------------------------------------------------------------------
   *  Parser
   * --------------------------------------------------------------------- */

  class Parser {
    constructor(source) {
      this.source = source;
      this.tokens = new Lexer(source).tokenize();
      this.i = 0;
      this.structs = new Map();
      this.functions = [];
      this.prototypes = [];
      this.globals = [];
      this.nextDeclarationId = 1;
    }

    peek(offset = 0) {
      return this.tokens[Math.min(this.i + offset, this.tokens.length - 1)];
    }

    at(value) {
      return this.peek().value === value;
    }

    match(value) {
      if (this.at(value)) {
        this.i++;
        return true;
      }
      return false;
    }

    expect(value, message) {
      if (!this.at(value)) {
        const t = this.peek();
        throw new ParseError(message || `此处应为 “${value}”，实际是 “${t.text || t.value}”`, t.line, t.col);
      }
      return this.tokens[this.i++];
    }

    expectType(type, message) {
      if (this.peek().type !== type) {
        const t = this.peek();
        throw new ParseError(message || `此处应为 ${type}，实际是 “${t.text || t.value}”`, t.line, t.col);
      }
      return this.tokens[this.i++];
    }

    error(message, token = this.peek()) {
      throw new ParseError(message, token.line, token.col);
    }

    isTypeStart(token = this.peek()) {
      if (token.type === "kw") {
        return ["int", "char", "float", "double", "void", "struct", "const", "unsigned", "signed", "long", "short", "static", "volatile", "extern"].includes(token.value);
      }
      return false;
    }

    isDeclarationStart() {
      return this.isTypeStart();
    }

    parse() {
      while (this.peek().type !== "eof") {
        this.parseExternal();
      }
      return {
        structs: this.structs,
        functions: this.functions,
        prototypes: this.prototypes,
        globals: this.globals,
        source: this.source,
      };
    }

    parseExternal() {
      const line = this.peek().line;
      const spec = this.parseDeclSpecifiers();
      if (this.match(";")) {
        if (!spec.type) this.error("只有结构体定义可以单独以分号结束", this.peek(-1));
        return;
      }

      const declarator = this.parseDeclarator(spec.type, { allowFunction: true, allowAbstract: false });
      if (!declarator.name) this.error("声明缺少标识符");

      if (declarator.type.kind === "func") {
        if (this.at("{")) {
          const body = this.parseBlock();
          this.functions.push({
            name: declarator.name,
            returnType: declarator.type.returnType,
            params: declarator.type.params,
            body,
            line,
            storage: spec.storage,
          });
          return;
        }
        if (this.match(";")) {
          this.prototypes.push({
            name: declarator.name,
            returnType: declarator.type.returnType,
            params: declarator.type.params,
            line,
          });
          return;
        }
        this.error("函数声明后应为函数体或分号");
      }

      // global variable(s)
      let first = true;
      let current = declarator;
      while (true) {
        let init = null;
        if (this.match("=")) init = this.parseInitializer();
        this.globals.push({
          name: current.name,
          type: current.type,
          init,
          line: first ? line : current.line,
          storage: spec.storage,
        });
        first = false;
        if (!this.match(",")) break;
        current = this.parseDeclarator(spec.type, { allowFunction: false, allowAbstract: false });
        if (!current.name) this.error("声明缺少标识符");
      }
      this.expect(";", "全局变量声明末尾缺少分号");
    }

    parseDeclSpecifiers() {
      let storage = null;
      let base = null;
      let longCount = 0;
      const start = this.peek();

      while (true) {
        const t = this.peek();
        if (t.type !== "kw") break;
        if (t.value === "static" || t.value === "extern") {
          storage = t.value;
          this.i++;
          continue;
        }
        if (["const", "volatile", "unsigned", "signed", "short"].includes(t.value)) {
          this.i++;
          if (!base) base = makeIntType();
          continue;
        }
        if (t.value === "long") {
          this.i++;
          longCount++;
          if (!base) base = makeIntType();
          continue;
        }
        if (t.value === "int") {
          this.i++;
          base = makeIntType();
          continue;
        }
        if (t.value === "char") {
          this.i++;
          base = makeCharType();
          continue;
        }
        if (t.value === "double") {
          this.i++;
          base = makeDoubleType();
          continue;
        }
        if (t.value === "float") {
          this.i++;
          base = makeFloatType();
          continue;
        }
        if (t.value === "void") {
          this.i++;
          base = makeVoidType();
          continue;
        }
        if (t.value === "struct") {
          this.i++;
          const nameTok = this.peek();
          if (nameTok.type !== "id") this.error("struct 后应为结构体名称");
          this.i++;
          const name = nameTok.value;
          if (this.at("{")) {
            this.parseStructBody(name);
          } else if (!this.structs.has(name)) {
            this.structs.set(name, { name, fields: [], complete: false, size: null, align: null });
          }
          base = makeStructType(name);
          continue;
        }
        break;
      }

      if (longCount >= 2) base = makeLongLongType();
      if (!base) this.error("此处应为类型（int、char、double、long long、void 或 struct）", start);
      return { type: base, storage };
    }

    parseStructBody(name) {
      const start = this.peek();
      if (this.structs.has(name)) {
        const old = this.structs.get(name);
        if (!old.complete) {
          old.complete = true;
          old.fields = [];
        } else {
          this.error(`结构体 ${name} 被重复定义`, start);
        }
      } else {
        this.structs.set(name, { name, fields: [], complete: true, size: null, align: null });
      }
      const def = this.structs.get(name);
      this.expect("{", "结构体定义缺少 {");
      while (!this.at("}")) {
        if (this.peek().type === "eof") this.error("结构体定义未闭合");
        const spec = this.parseDeclSpecifiers();
        let first = true;
        while (true) {
          const decl = this.parseDeclarator(spec.type, { allowFunction: false, allowAbstract: false });
          if (!decl.name) this.error("结构体字段缺少名称");
          def.fields.push({ name: decl.name, type: decl.type, line: decl.line });
          first = false;
          if (!this.match(",")) break;
        }
        this.expect(";", "结构体字段声明末尾缺少分号");
      }
      this.expect("}");
    }

    parseDeclarator(baseType, options = {}) {
      const allowFunction = !!options.allowFunction;
      const allowAbstract = !!options.allowAbstract;
      const allowVla = !!options.allowVla;
      const line = this.peek().line;
      let type = baseType;

      while (this.match("*")) {
        type = makePtrType(type);
        while (this.peek().type === "kw" && ["const", "volatile"].includes(this.peek().value)) this.i++;
      }

      let name = null;
      if (this.peek().type === "id") {
        name = this.peek().value;
        this.i++;
      } else if (!allowAbstract) {
        this.error("声明缺少标识符");
      }

      if (allowFunction && this.at("(")) {
        const params = this.parseParams();
        type = { kind: "func", returnType: type, params, name };
      } else {
        const dimensions = [];
        while (this.match("[")) {
          let count = null;
          let countExpr = null;
          if (!this.at("]")) {
            const sizeExpr = this.parseExpression();
            const constant = this.tryConstInt(sizeExpr);
            if (constant == null) {
              if (!allowVla) this.error("数组长度必须是常量表达式", this.peek());
              countExpr = sizeExpr;
            } else {
              count = constant;
              if (count < 0) this.error("数组长度不能为负数", this.peek());
            }
          }
          this.expect("]", "数组声明缺少 ]");
          dimensions.push({ count, countExpr });
        }
        // C declarators read left to right, but the leftmost dimension is
        // the outermost array. Build the type from the innermost one out.
        for (let d = dimensions.length - 1; d >= 0; d--) {
          const { count, countExpr } = dimensions[d];
          type = {
            kind: "array",
            of: type,
            count,
            countExpr,
            size: count == null ? null : type.size * count,
            align: type.align,
          };
        }
      }

      return { name, type, line };
    }

    parseParams() {
      this.expect("(");
      const params = [];
      if (this.match(")")) return params;
      if (this.at("void") && this.peek(1).value === ")") {
        this.i += 2;
        return params;
      }
      while (true) {
        const spec = this.parseDeclSpecifiers();
        const decl = this.parseDeclarator(spec.type, { allowFunction: false, allowAbstract: true, allowVla: true });
        let type = decl.type;
        if (type.kind === "array") {
          if (this.hasDynamicArraySize(type.of)) {
            this.error("函数参数暂不支持多维变长数组", this.peek(-1));
          }
          type = makePtrType(type.of);
        }
        if (type.kind === "func") type = makePtrType(type.returnType);
        params.push({ name: decl.name || `arg${params.length}`, type });
        if (!this.match(",")) break;
      }
      this.expect(")", "参数列表缺少 )");
      return params;
    }

    hasDynamicArraySize(type) {
      let current = type;
      while (current && current.kind === "array") {
        if (current.countExpr) return true;
        current = current.of;
      }
      return false;
    }

    tryConstInt(node) {
      switch (node.kind) {
        case "Num":
          if (node.isFloat) return null;
          return node.isLongLong ? Number(node.bigValue != null ? node.bigValue : node.value) : node.value;
        case "Char": return node.value;
        case "Binary": {
          const a = this.tryConstInt(node.left);
          if (a == null) return null;
          const b = this.tryConstInt(node.right);
          if (b == null) return null;
          switch (node.op) {
            case "+": return a + b;
            case "-": return a - b;
            case "*": return a * b;
            case "/":
              if (b === 0) this.error("数组长度表达式除以零");
              return Math.trunc(a / b);
            case "%":
              if (b === 0) this.error("数组长度表达式除以零");
              return a % b;
            case "<<": return a << b;
            case ">>": return a >> b;
            default: return null;
          }
        }
        case "Unary": {
          const v = this.tryConstInt(node.expr);
          if (v == null) return null;
          if (node.op === "-") return -v;
          if (node.op === "+") return v;
          return null;
        }
        default: return null;
      }
    }

    constInt(node) {
      const value = this.tryConstInt(node);
      if (value == null) this.error("数组长度必须是常量表达式");
      return value;
    }

    parseTypeName() {
      const spec = this.parseDeclSpecifiers();
      const decl = this.parseDeclarator(spec.type, { allowFunction: false, allowAbstract: true });
      return decl.type;
    }

    parseBlock() {
      const line = this.peek().line;
      this.expect("{", "语句块缺少 {");
      const statements = [];
      while (!this.at("}")) {
        if (this.peek().type === "eof") this.error("语句块未闭合");
        statements.push(this.parseStatement());
      }
      const end = this.expect("}");
      return { kind: "Block", statements, line, endLine: end.line };
    }

    parseStatement() {
      const t = this.peek();
      const line = t.line;

      if (this.at("{")) return this.parseBlock();
      if (this.match(";")) return { kind: "Empty", line };

      if (this.at("if")) {
        this.i++;
        this.expect("(", "if 后缺少 (");
        const cond = this.parseExpression();
        this.expect(")", "if 条件缺少 )");
        const then = this.parseStatement();
        let otherwise = null;
        if (this.match("else")) otherwise = this.parseStatement();
        return { kind: "If", cond, then, otherwise, line };
      }

      if (this.at("while")) {
        this.i++;
        this.expect("(", "while 后缺少 (");
        const cond = this.parseExpression();
        this.expect(")", "while 条件缺少 )");
        const body = this.parseStatement();
        return { kind: "While", cond, body, line };
      }

      if (this.at("for")) {
        this.i++;
        this.expect("(", "for 后缺少 (");
        let init = null;
        if (!this.at(";")) {
          if (this.isDeclarationStart()) init = this.parseDeclaration(false);
          else {
            init = { kind: "ExprStmt", expr: this.parseExpression(), line: this.peek().line };
            this.expect(";", "for 初始化表达式缺少 ;");
          }
        } else {
          this.expect(";");
        }
        const cond = this.at(";") ? null : this.parseExpression();
        this.expect(";", "for 条件后缺少 ;");
        const update = this.at(")") ? null : this.parseExpression();
        this.expect(")", "for 条件缺少 )");
        const body = this.parseStatement();
        return { kind: "For", init, cond, update, body, line };
      }

      if (this.at("return")) {
        this.i++;
        const expr = this.at(";") ? null : this.parseExpression();
        this.expect(";", "return 语句缺少分号");
        return { kind: "Return", expr, line };
      }

      if (this.at("break")) {
        this.i++;
        this.expect(";", "break 后缺少分号");
        return { kind: "Break", line };
      }

      if (this.at("continue")) {
        this.i++;
        this.expect(";", "continue 后缺少分号");
        return { kind: "Continue", line };
      }

      if (this.isDeclarationStart()) {
        return this.parseDeclaration(true);
      }

      const expr = this.parseExpression();
      this.expect(";", "表达式语句缺少分号");
      return { kind: "ExprStmt", expr, line };
    }

    parseDeclaration(expectSemicolon) {
      const line = this.peek().line;
      const spec = this.parseDeclSpecifiers();
      const declarations = [];
      if (this.match(";")) return { kind: "Declaration", declarations, line };

      while (true) {
        const decl = this.parseDeclarator(spec.type, {
          allowFunction: false,
          allowAbstract: false,
          allowVla: !spec.storage,
        });
        let init = null;
        if (this.match("=")) init = this.parseInitializer();
        declarations.push({
          id: this.nextDeclarationId++,
          name: decl.name,
          type: decl.type,
          init,
          line: decl.line,
          static: spec.storage === "static",
        });
        if (!this.match(",")) break;
      }
      if (expectSemicolon) this.expect(";", "变量声明末尾缺少分号");
      else this.expect(";", "for 初始化声明末尾缺少分号");
      return { kind: "Declaration", declarations, line };
    }

    parseInitializer() {
      const line = this.peek().line;
      if (this.match("{")) {
        const items = [];
        if (!this.at("}")) {
          while (true) {
            items.push(this.parseInitializer());
            if (!this.match(",")) break;
            if (this.at("}")) break;
          }
        }
        this.expect("}", "初始化列表缺少 }");
        return { kind: "InitList", items, line };
      }
      return this.parseAssignment();
    }

    parseExpression() {
      let expr = this.parseAssignment();
      while (this.match(",")) {
        const right = this.parseAssignment();
        expr = { kind: "Binary", op: ",", left: expr, right, line: expr.line };
      }
      return expr;
    }

    parseAssignment() {
      const left = this.parseConditional();
      if (this.peek().type === "op" && ["=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>="].includes(this.peek().value)) {
        const op = this.peek().value;
        const line = this.peek().line;
        this.i++;
        const right = this.parseAssignment();
        return { kind: "Assign", op, target: left, value: right, line };
      }
      return left;
    }

    parseConditional() {
      const cond = this.parseBinary(1);
      if (this.match("?")) {
        const then = this.parseAssignment();
        this.expect(":", "三元表达式缺少 :");
        const otherwise = this.parseConditional();
        return { kind: "Ternary", cond, then, otherwise, line: cond.line };
      }
      return cond;
    }

    parseBinary(minPrec) {
      let left = this.parseUnary();
      const precedence = {
        "||": 1, "&&": 2, "|": 3, "^": 4, "&": 5,
        "==": 6, "!=": 6, "<": 7, ">": 7, "<=": 7, ">=": 7,
        "<<": 8, ">>": 8, "+": 9, "-": 9, "*": 10, "/": 10, "%": 10,
      };
      while (true) {
        const op = this.peek().value;
        const prec = precedence[op];
        if (!prec || prec < minPrec) break;
        const line = this.peek().line;
        this.i++;
        const right = this.parseBinary(prec + 1);
        left = { kind: "Binary", op, left, right, line };
      }
      return left;
    }

    parseUnary() {
      const t = this.peek();

      if (["++", "--", "+", "-", "!", "~", "&", "*"].includes(t.value) && t.type === "op") {
        this.i++;
        const expr = this.parseUnary();
        return { kind: "Unary", op: t.value, expr, line: t.line };
      }

      if (this.at("sizeof")) {
        this.i++;
        if (this.at("(") && this.isTypeStart(this.peek(1))) {
          this.i++;
          const type = this.parseTypeName();
          this.expect(")", "sizeof 缺少 )");
          return { kind: "SizeofType", type, line: t.line };
        }
        const expr = this.parseUnary();
        return { kind: "SizeofExpr", expr, line: t.line };
      }

      if (this.at("(") && this.isTypeStart(this.peek(1))) {
        this.i++;
        const type = this.parseTypeName();
        this.expect(")", "类型转换缺少 )");
        const expr = this.parseUnary();
        return { kind: "Cast", type, expr, line: t.line };
      }

      return this.parsePostfix();
    }

    parsePostfix() {
      let expr = this.parsePrimary();
      while (true) {
        if (this.match("(")) {
          const args = [];
          if (!this.at(")")) {
            while (true) {
              args.push(this.parseAssignment());
              if (!this.match(",")) break;
            }
          }
          this.expect(")", "函数调用缺少 )");
          expr = { kind: "Call", callee: expr, args, line: expr.line };
          continue;
        }
        if (this.match("[")) {
          const index = this.parseExpression();
          this.expect("]", "下标访问缺少 ]");
          expr = { kind: "Index", base: expr, index, line: expr.line };
          continue;
        }
        if (this.match(".")) {
          const field = this.expectType("id", "成员访问缺少字段名");
          expr = { kind: "Member", base: expr, field: field.value, arrow: false, line: expr.line };
          continue;
        }
        if (this.match("->")) {
          const field = this.expectType("id", "-> 后缺少字段名");
          expr = { kind: "Member", base: expr, field: field.value, arrow: true, line: expr.line };
          continue;
        }
        if (this.at("++") || this.at("--")) {
          const op = this.peek().value;
          const line = this.peek().line;
          this.i++;
          expr = { kind: "Postfix", op, expr, line };
          continue;
        }
        break;
      }
      return expr;
    }

    parsePrimary() {
      const t = this.peek();
      if (t.type === "num") {
        this.i++;
        return {
          kind: "Num",
          value: t.value,
          isFloat: !!t.isFloat,
          isFloat32: !!t.isFloat32,
          isLongLong: !!t.isLongLong,
          bigValue: t.bigValue,
          line: t.line,
        };
      }
      if (t.type === "char") {
        this.i++;
        return { kind: "Char", value: t.value, line: t.line };
      }
      if (t.type === "str") {
        this.i++;
        return { kind: "Str", value: t.value, line: t.line };
      }
      if (t.type === "id") {
        this.i++;
        return { kind: "Var", name: t.value, line: t.line };
      }
      if (this.match("(")) {
        const expr = this.parseExpression();
        this.expect(")", "括号表达式缺少 )");
        return expr;
      }
      this.error(`此处应为表达式，实际是 “${t.text || t.value}”`, t);
    }
  }

  /* -----------------------------------------------------------------------
   *  Runtime values
   * --------------------------------------------------------------------- */

  class Ptr {
    constructor(object, offset, pointeeType) {
      this.object = object;
      this.objectId = object ? object.id : null;
      this.offset = offset || 0;
      this.addr = object ? object.addr + this.offset : 0;
      this.pointeeType = pointeeType || makeVoidType();
      this.isNull = !object;
    }

    static null() {
      return new Ptr(null, 0, makeVoidType());
    }

    retype(type) {
      if (this.isNull) return Ptr.null();
      return new Ptr(this.object, this.offset, type);
    }
  }

  class StructValue {
    constructor(type, values) {
      this.type = type;
      this.values = values || new Map(); // relative byte offset -> value
    }
  }

  class DoubleValue {
    constructor(value) {
      this.value = Number(value);
    }

    valueOf() {
      return this.value;
    }

    toString() {
      return String(this.value);
    }
  }

  class LongLongValue {
    constructor(value) {
      this.value = typeof value === "bigint" ? value : BigInt(value);
    }

    valueOf() {
      return Number(this.value);
    }

    toString() {
      return this.value.toString();
    }
  }

  let nextObjectId = 1;

  class MemObject {
    constructor(opts) {
      this.id = nextObjectId++;
      this.kind = opts.kind;
      this.name = opts.name;
      this.displayName = opts.displayName || opts.name;
      this.type = opts.type || null;
      this.addr = opts.addr;
      this.size = opts.size;
      this.alive = true;
      this.freedReason = null;
      this.frameId = opts.frameId || null;
      this.frameName = opts.frameName || null;
      this.scopeId = opts.scopeId || null;
      this.createdAt = opts.createdAt || 0;
      this.staticKey = opts.staticKey || null;
      this.hidden = !!opts.hidden;
      this.cells = new Map();
      this.cellList = [];
      this.isHeap = opts.kind === "heap";
      this.bytes = this.isHeap ? new Uint8Array(opts.size) : null;
      this.views = new Map();
      this.pointerMap = new Map();
      this.allocIndex = opts.allocIndex || 0;
      this.stringValue = null;
    }

    addCell(offset, size, type, label) {
      const cell = {
        offset,
        size,
        type,
        label,
        value: zeroValue(type),
      };
      this.cells.set(offset, cell);
      this.cellList.push(cell);
      this.cellList.sort((a, b) => a.offset - b.offset);
      return cell;
    }

    cellAt(offset) {
      return this.cells.get(offset) || null;
    }

    labelAt(offset) {
      const cell = this.cellAt(offset);
      if (cell) return cell.label;
      return `${this.displayName} + ${offset}`;
    }

    markDead(reason) {
      if (!this.alive) return;
      this.alive = false;
      this.freedReason = reason;
    }
  }

  /* -----------------------------------------------------------------------
   *  Interpreter
   * --------------------------------------------------------------------- */

  const POINTER_PALETTE = [
    "#2563eb", "#b45309", "#7c3aed", "#be123c", "#047857",
    "#0369a1", "#c2410c", "#a21caf", "#4d7c0f", "#0f766e",
    "#db2777", "#a16207",
  ];

  // The colour belongs to the memory object, not to a particular arrow.
  // Every pointer that targets this object uses the same colour.
  function baseAccentForObject(obj) {
    if (!obj || !obj.alive || obj.kind === "ghost") return "#dc2626";
    const index = ((obj.createdAt || 1) * 5 + (obj.allocIndex || 0) * 3) % POINTER_PALETTE.length;
    return POINTER_PALETTE[index];
  }

  // A pointer variable borrows the colour of its target, so the block stripe
  // and the arrow that leaves it tell the same story.
  function accentForObject(obj, seen) {
    if (!obj || !obj.alive || obj.kind === "ghost") return "#dc2626";
    const visited = seen || new Set();
    if (obj.type && obj.type.kind === "ptr" && !visited.has(obj.id)) {
      const cell = obj.cellList[0];
      const target = cell && cell.value instanceof Ptr ? cell.value.object : null;
      if (target && !visited.has(target.id)) {
        visited.add(obj.id);
        return accentForObject(target, visited);
      }
    }
    return baseAccentForObject(obj);
  }

  const TYPE_COLORS = {
    int: "#0369a1",
    char: "#b91c1c",
    float: "#7c3aed",
    double: "#7c3aed",
    longlong: "#0f766e",
    ptr: "#6d28d9",
    struct: "#92400e",
    array: "#047857",
    void: "#475569",
  };

  class ReturnSignal {
    constructor(value) { this.value = value; }
  }
  class InputSignal {
    constructor(request) { this.request = request; }
  }
  class BreakSignal {}
  class ContinueSignal {}

  class Interpreter {
    constructor(options = {}) {
      this.maxSteps = options.maxSteps || 3000;
      this.maxCallDepth = options.maxCallDepth || 40;
      this.maxVlaElements = options.maxVlaElements || 10000;
      this.stdin = typeof options.stdin === "string" ? options.stdin : "";
      this.stdinEof = !!options.stdinEof;
      this.reset();
    }

    reset() {
      this.source = "";
      this.program = null;
      this.structs = new Map();
      this.functions = new Map();
      this.prototypes = new Map();
      this.globals = new Map();
      this.staticObjects = [];
      this.heapObjects = [];
      this.allObjects = new Map();
      this.frames = [];
      this.currentFrame = null;
      this.staticLocals = new Map();
      this.stringLiterals = new Map();
      this.steps = [];
      this.output = "";
      this.error = null;
      this.currentLine = 1;
      this.nextFrameId = 1;
      this.nextScopeId = 1;
      this.createdAt = 0;
      this.staticTop = 0x1000;
      this.stackTop = 0x7ffc8000;
      this.heapTop = 0x20000000;
      this.heapIndex = 0;
      this.limitHit = false;
      this.inGlobalInit = false;
      this.unwinding = 0;
      this.suppressCheckpoint = false;
      this.stdinPos = 0;
      this.lastSnapshot = null;
      this.lastFreed = null;
      this.lastOutputDelta = "";
      this.activeReturnValues = [];
      this.returnValueSeq = 0;
      this.statementToken = 0;
      this.statementSeq = 0;
    }

    /* ----- addresses & allocation ----- */

    allocStaticAddress(size, align) {
      this.staticTop = alignTo(this.staticTop, Math.max(align || 1, 8));
      const addr = this.staticTop;
      this.staticTop += Math.max(size, 1) + 8;
      return addr;
    }

    allocStackAddress(size, align) {
      const a = Math.max(align || 1, 8);
      this.stackTop = alignTo(this.stackTop - Math.max(size, 1), a) - 8;
      return this.stackTop + 8;
    }

    allocHeapAddress(size) {
      this.heapTop = alignTo(this.heapTop, 16);
      const addr = this.heapTop;
      this.heapTop += Math.max(size, 1) + 16;
      return addr;
    }

    resolveStruct(type) {
      if (type.kind !== "struct") return type;
      const def = this.structs.get(type.name);
      if (!def) throw new CError(`未知的结构体 struct ${type.name}`, this.currentLine);
      if (!def.complete) throw new CError(`结构体 struct ${type.name} 尚未定义完整`, this.currentLine);
      if (def.size != null) {
        type.size = def.size;
        type.align = def.align;
        return type;
      }
      if (def.resolving) throw new CError(`结构体 struct ${type.name} 包含非法的值类型递归`, this.currentLine);
      def.resolving = true;
      let offset = 0;
      let maxAlign = 1;
      for (const field of def.fields) {
        this.resolveType(field.type);
        const size = this.sizeOf(field.type);
        const align = this.alignOf(field.type);
        offset = alignTo(offset, align);
        field.offset = offset;
        offset += size;
        maxAlign = Math.max(maxAlign, align);
      }
      def.size = alignTo(Math.max(offset, 1), maxAlign);
      def.align = maxAlign;
      def.resolving = false;
      type.size = def.size;
      type.align = def.align;
      return type;
    }

    resolveType(type) {
      if (!type) return type;
      if (type.kind === "struct") this.resolveStruct(type);
      if (type.kind === "array") this.resolveType(type.of);
      // Do not resolve a pointer's pointee here: `struct Node *next` inside
      // `struct Node` would otherwise look like an illegal value recursion.
      return type;
    }

    structDef(name) {
      const def = this.structs.get(name);
      if (!def) throw new CError(`未知的结构体 struct ${name}`, this.currentLine);
      if (def.size == null) this.resolveStruct(makeStructType(name));
      return def;
    }

    sizeOf(type) {
      type = this.resolveType(type);
      if (type.kind === "struct") return this.structDef(type.name).size;
      if (type.kind === "array") return this.sizeOf(type.of) * type.count;
      if (type.kind === "void") return 0;
      return type.size;
    }

    alignOf(type) {
      if (type.kind === "struct") return this.structDef(type.name).align;
      if (type.kind === "array") return this.alignOf(type.of);
      return type.align || 1;
    }

    buildLayout(type, base, label, out) {
      type = this.resolveType(type);
      if (type.kind === "array") {
        const size = this.sizeOf(type.of);
        for (let i = 0; i < type.count; i++) {
          this.buildLayout(type.of, base + i * size, `${label}[${i}]`, out);
        }
        return;
      }
      if (type.kind === "struct") {
        const def = this.structDef(type.name);
        for (const field of def.fields) {
          this.buildLayout(field.type, base + field.offset, `${label}.${field.name}`, out);
        }
        return;
      }
      out.push({ offset: base, type, label });
    }

    createObject(opts) {
      const kind = opts.kind;
      const type = opts.type || null;
      let size = opts.size;
      if (size == null) size = this.sizeOf(type);
      let addr;
      if (kind === "heap") addr = this.allocHeapAddress(size);
      else if (kind === "stack") addr = this.allocStackAddress(size, this.alignOf(type));
      else addr = this.allocStaticAddress(size, this.alignOf(type));

      const obj = new MemObject({
        kind,
        name: opts.name,
        displayName: opts.displayName || opts.name,
        type,
        addr,
        size,
        frameId: opts.frameId || null,
        frameName: opts.frameName || null,
        scopeId: opts.scopeId || null,
        createdAt: ++this.createdAt,
        staticKey: opts.staticKey || null,
        hidden: opts.hidden || false,
        allocIndex: opts.allocIndex || 0,
      });

      if (kind !== "heap" && type) {
        const layout = [];
        this.buildLayout(type, 0, opts.name, layout);
        for (const item of layout) {
          obj.addCell(item.offset, this.sizeOf(item.type), item.type, item.label);
        }
        if (type.kind === "array" && type.of.kind === "char") {
          obj.stringValue = "";
        }
      }

      this.allObjects.set(obj.id, obj);
      if (kind === "heap") {
        this.heapObjects.push(obj);
      } else if (kind === "static" || kind === "string") {
        this.staticObjects.push(obj);
      }
      return obj;
    }

    createHeap(size, name) {
      this.heapIndex++;
      const obj = this.createObject({
        kind: "heap",
        name: name || `heap#${this.heapIndex}`,
        displayName: name || `堆块 #${this.heapIndex}`,
        size,
        allocIndex: this.heapIndex,
      });
      return obj;
    }

    createStringObject(value) {
      if (this.stringLiterals.has(value)) return this.stringLiterals.get(value);
      const chars = Array.from(value).map((ch) => ch.charCodeAt(0));
      const count = chars.length + 1;
      const type = makeArrayType(makeCharType(), count);
      const obj = this.createObject({
        kind: "string",
        name: `"${value.length > 14 ? value.slice(0, 14) + "…" : value}"`,
        displayName: "字符串常量",
        type,
        hidden: true,
      });
      for (let i = 0; i < chars.length; i++) this.setTypedCell(obj, i, chars[i]);
      this.setTypedCell(obj, chars.length, 0);
      obj.stringValue = value;
      this.stringLiterals.set(value, obj);
      return obj;
    }

    /* ----- cells ----- */

    cellFor(obj, offset, type) {
      const cell = obj.cellAt(offset);
      if (cell) return cell;
      // A pointer into an aggregate base can be resolved to its first cell.
      if (type && isAggregate(type) && offset === 0) {
        const first = obj.cellList[0];
        if (first) return first;
      }
      return null;
    }

    setTypedCell(obj, offset, value) {
      const cell = obj.cellAt(offset);
      if (!cell) throw new CError(`内存写入越界（${obj.displayName}）`, this.currentLine);
      cell.value = value;
      if (obj.type && obj.type.kind === "array" && obj.type.of.kind === "char") {
        obj.stringValue = this.readCStringFromObject(obj, obj.type.count, true);
      }
    }

    getTypedCell(obj, offset) {
      const cell = obj.cellAt(offset);
      if (!cell) throw new CError(`内存读取越界（${obj.displayName}）`, this.currentLine);
      return cell;
    }

    readCStringFromObject(obj, max, allowNull) {
      let out = "";
      for (let i = 0; i < max; i++) {
        if (obj.kind === "heap") {
          if (i >= obj.size) break;
          const code = obj.bytes[i];
          if (code === 0) return out;
          out += String.fromCharCode(code);
        } else {
          const cell = obj.cellAt(i);
          if (!cell) break;
          const code = Number(cell.value);
          if (code === 0) return out;
          out += String.fromCharCode(code);
        }
      }
      return out;
    }

    readHeap(obj, offset, type, line) {
      if (!obj.alive) throw this.danglingError(obj, line);
      const size = this.sizeOf(type);
      if (offset < 0 || offset + size > obj.size) {
        throw new CError(`堆访问越界：需要 ${size} 字节，但块只剩 ${Math.max(0, obj.size - offset)} 字节`, line);
      }
      if (type.kind === "ptr" || type.kind === "void") {
        return obj.pointerMap.get(offset) || Ptr.null();
      }
      if (type.kind === "struct") {
        const def = this.structDef(type.name);
        const values = new Map();
        for (const field of def.fields) {
          values.set(field.offset, this.readHeap(obj, offset + field.offset, field.type, line));
        }
        return new StructValue(type, values);
      }
      if (type.kind === "array") {
        if (type.of.kind === "char") {
          let out = "";
          for (let i = 0; i < type.count; i++) out += String.fromCharCode(obj.bytes[offset + i]);
          return out;
        }
        const values = new Map();
        for (let i = 0; i < type.count; i++) {
          values.set(i * this.sizeOf(type.of), this.readHeap(obj, offset + i * this.sizeOf(type.of), type.of, line));
        }
        return new StructValue(type, values);
      }
      if (type.kind === "char") return obj.bytes[offset];
      if (type.kind === "int") {
        const dv = new DataView(obj.bytes.buffer, obj.bytes.byteOffset + offset, 4);
        return dv.getInt32(0, true);
      }
      if (type.kind === "double") {
        const dv = new DataView(obj.bytes.buffer, obj.bytes.byteOffset + offset, 8);
        return new DoubleValue(dv.getFloat64(0, true));
      }
      if (type.kind === "float") {
        const dv = new DataView(obj.bytes.buffer, obj.bytes.byteOffset + offset, 4);
        return new DoubleValue(dv.getFloat32(0, true));
      }
      if (type.kind === "longlong") {
        const dv = new DataView(obj.bytes.buffer, obj.bytes.byteOffset + offset, 8);
        return new LongLongValue(dv.getBigInt64(0, true));
      }
      if (type.kind === "void") return 0;
      throw new CError(`不支持读取 ${typeLabel(type)} 类型`, line);
    }

    writeHeap(obj, offset, type, value, line, label) {
      if (!obj.alive) throw this.danglingError(obj, line);
      const size = this.sizeOf(type);
      if (offset < 0 || offset + size > obj.size) {
        throw new CError(`堆访问越界：需要 ${size} 字节，但块只剩 ${Math.max(0, obj.size - offset)} 字节`, line);
      }
      if (type.kind === "ptr" || type.kind === "void") {
        obj.pointerMap.set(offset, value || Ptr.null());
        obj.views.set(offset, { offset, size, type, label: label || "ptr", value: value || Ptr.null() });
        return;
      }
      if (type.kind === "struct") {
        const def = this.structDef(type.name);
        for (const field of def.fields) {
          const rel = value && value.values ? value.values.get(field.offset) : zeroValue(field.type);
          this.writeHeap(obj, offset + field.offset, field.type, rel, line, field.name);
        }
        return;
      }
      if (type.kind === "array") {
        // Used by string copies into heap arrays.
        if (type.of.kind === "char") {
          const text = typeof value === "string" ? value : "";
          for (let i = 0; i < type.count; i++) {
            obj.bytes[offset + i] = text.charCodeAt(i) || 0;
          }
          obj.views.set(offset, { offset, size, type, label: label || "char[]", value: text });
          return;
        }
        return;
      }
      if (type.kind === "char") {
        obj.bytes[offset] = Number(value) & 0xff;
      } else if (type.kind === "int") {
        const dv = new DataView(obj.bytes.buffer, obj.bytes.byteOffset + offset, 4);
        dv.setInt32(0, Number(value) | 0, true);
      } else if (type.kind === "double") {
        const dv = new DataView(obj.bytes.buffer, obj.bytes.byteOffset + offset, 8);
        dv.setFloat64(0, this.toNumber(value), true);
      } else if (type.kind === "float") {
        const dv = new DataView(obj.bytes.buffer, obj.bytes.byteOffset + offset, 4);
        dv.setFloat32(0, this.toNumber(value), true);
      } else if (type.kind === "longlong") {
        const dv = new DataView(obj.bytes.buffer, obj.bytes.byteOffset + offset, 8);
        dv.setBigInt64(0, this.toBigInt(value), true);
      } else {
        throw new CError(`不支持写入 ${typeLabel(type)} 类型`, line);
      }
      obj.views.set(offset, {
        offset, size, type, label: label || (
          type.kind === "char" ? "char" :
            type.kind === "double" ? "double" :
              type.kind === "float" ? "float" :
                type.kind === "longlong" ? "long long" : "int"
        ), value,
      });
    }

    danglingError(obj, line) {
      if (obj.kind === "heap") {
        return new CError(`悬垂指针：${obj.displayName} 已经被 free，内存不再有效`, line);
      }
      return new CError(`悬垂指针：${obj.name} 已离开作用域，所指向的栈内存已失效`, line);
    }

    readAt(obj, offset, type, line) {
      if (!obj.alive) throw this.danglingError(obj, line);
      if (obj.kind === "heap") return this.readHeap(obj, offset, type, line);
      if (type.kind === "array") return new StructValue(type, new Map());
      if (type.kind === "struct") {
        const def = this.structDef(type.name);
        const values = new Map();
        for (const field of def.fields) {
          values.set(field.offset, this.readAt(obj, offset + field.offset, field.type, line));
        }
        return new StructValue(type, values);
      }
      const cell = obj.cellAt(offset);
      if (!cell) throw new CError(`内存读取越界：${obj.displayName} 偏移 ${offset}`, line);
      return cell.value;
    }

    writeAt(obj, offset, type, value, line, label) {
      if (!obj.alive) throw this.danglingError(obj, line);
      if (obj.kind === "heap") {
        this.writeHeap(obj, offset, type, value, line, label);
        return;
      }
      if (type.kind === "struct") {
        const def = this.structDef(type.name);
        for (const field of def.fields) {
          const rel = value && value.values ? value.values.get(field.offset) : zeroValue(field.type);
          this.writeAt(obj, offset + field.offset, field.type, rel, line, field.name);
        }
        return;
      }
      if (type.kind === "array") return;
      const cell = obj.cellAt(offset);
      if (!cell) throw new CError(`内存写入越界：${obj.displayName} 偏移 ${offset}`, line);
      cell.value = value;
      if (obj.type && obj.type.kind === "array" && obj.type.of.kind === "char") {
        obj.stringValue = this.readCStringFromObject(obj, obj.type.count, true);
      }
    }

    /* ----- lvalues & pointers ----- */

    lvalue(obj, offset, type, label) {
      return { object: obj, offset, type, label: label || obj.labelAt(offset), addr: obj.addr + offset };
    }

    lvalueForPointer(ptr, label) {
      if (!ptr || ptr.isNull) throw new CError("空指针解引用", this.currentLine);
      const obj = ptr.object || this.allObjects.get(ptr.objectId);
      if (!obj) throw new CError("指针指向了未知内存", this.currentLine);
      if (!obj.alive) throw this.danglingError(obj, this.currentLine);
      if (ptr.offset < 0 || ptr.offset >= obj.size) {
        throw new CError("指针越界：目标不在任何有效内存块中", this.currentLine);
      }
      return this.lvalue(obj, ptr.offset, ptr.pointeeType, label);
    }

    pointerToLValue(lv) {
      return new Ptr(lv.object, lv.offset, lv.type);
    }

    toRValue(lv) {
      if (lv.type.kind === "array") {
        if (lv.type.count === 0) {
          return new Ptr(lv.object, lv.offset, lv.type.of);
        }
        return new Ptr(lv.object, lv.offset, lv.type.of);
      }
      if (lv.type.kind === "struct") {
        return this.readAt(lv.object, lv.offset, lv.type, this.currentLine);
      }
      return this.readAt(lv.object, lv.offset, lv.type, this.currentLine);
    }

    readLValue(lv) {
      return this.toRValue(lv);
    }

    writeLValue(lv, value) {
      const coerced = this.coerce(lv.type, value);
      this.writeAt(lv.object, lv.offset, lv.type, coerced, this.currentLine, lv.label);
      return coerced;
    }

    coerce(type, value) {
      if (type.kind === "ptr") {
        if (value instanceof Ptr) {
          if (value.isNull) return Ptr.null();
          return value.retype(type.to);
        }
        if (typeof value === "number" && value === 0) return Ptr.null();
        throw new CError(`无法把该值转换为 ${typeLabel(type)}`, this.currentLine);
      }
      if (type.kind === "int") {
        if (value instanceof Ptr) throw new CError("不能把指针直接赋给 int", this.currentLine);
        return Number(value) | 0;
      }
      if (type.kind === "char") {
        if (value instanceof Ptr) throw new CError("不能把指针直接赋给 char", this.currentLine);
        return Math.trunc(Number(value)) & 0xff;
      }
      if (type.kind === "double") {
        if (value instanceof Ptr) throw new CError("不能把指针直接赋给 double", this.currentLine);
        if (value instanceof StructValue) throw new CError("不能把结构体赋给 double", this.currentLine);
        return new DoubleValue(value instanceof DoubleValue ? value.value : Number(value));
      }
      if (type.kind === "float") {
        if (value instanceof Ptr) throw new CError("不能把指针直接赋给 float", this.currentLine);
        if (value instanceof StructValue) throw new CError("不能把结构体赋给 float", this.currentLine);
        return new DoubleValue(Math.fround(value instanceof DoubleValue ? value.value : Number(value)));
      }
      if (type.kind === "longlong") {
        if (value instanceof Ptr) throw new CError("不能把指针直接赋给 long long", this.currentLine);
        if (value instanceof StructValue) throw new CError("不能把结构体赋给 long long", this.currentLine);
        if (value instanceof LongLongValue) return value;
        const n = value instanceof DoubleValue ? value.value : Number(value);
        return new LongLongValue(BigInt(Math.trunc(n)));
      }
      if (type.kind === "struct") {
        if (value instanceof StructValue) return value;
        throw new CError(`无法把该值转换为 ${typeLabel(type)}`, this.currentLine);
      }
      if (type.kind === "array") return value;
      return value;
    }

    truthy(value) {
      if (value instanceof Ptr) return !value.isNull;
      if (value instanceof DoubleValue) return value.value !== 0;
      if (value instanceof LongLongValue) return value.value !== 0n;
      return !!value;
    }

    toInt(value) {
      if (value instanceof Ptr) throw new CError("不能把指针当作整数使用（请显式转换）", this.currentLine);
      if (value instanceof LongLongValue) return Number(value.value) | 0;
      return Number(value instanceof DoubleValue ? value.value : value) | 0;
    }

    toNumber(value) {
      if (value instanceof Ptr) throw new CError("不能把指针当作数值使用（请显式转换）", this.currentLine);
      if (value instanceof DoubleValue) return value.value;
      if (value instanceof LongLongValue) return Number(value.value);
      return Number(value);
    }

    // Pointer arithmetic keeps the virtual object + offset model.
    pointerAdd(ptr, n, scale) {
      if (!ptr || ptr.isNull) throw new CError("不能对空指针做算术运算", this.currentLine);
      const elemSize = scale == null ? Math.max(1, this.sizeOf(ptr.pointeeType)) : scale;
      return new Ptr(ptr.object, ptr.offset + n * elemSize, ptr.pointeeType);
    }

    /* ----- scopes & variables ----- */

    pushFrame(name, callLine) {
      const frame = {
        id: this.nextFrameId++,
        name,
        depth: this.frames.length,
        callLine,
        scopes: [],
        objects: [],
        top: this.stackTop,
      };
      this.frames.push(frame);
      this.currentFrame = frame;
      this.pushScope();
      return frame;
    }

    popFrame(frame) {
      for (let i = frame.scopes.length - 1; i >= 0; i--) {
        this.closeScope(frame.scopes[i], false);
      }
      for (const obj of frame.objects) {
        if (obj.alive) obj.markDead(`函数 ${frame.name} 已返回`);
      }
      this.frames.pop();
      this.currentFrame = this.frames[this.frames.length - 1] || null;
    }

    pushScope() {
      const scope = {
        id: this.nextScopeId++,
        vars: new Map(),
        objects: [],
      };
      if (this.currentFrame) this.currentFrame.scopes.push(scope);
      return scope;
    }

    currentScope() {
      const frame = this.currentFrame;
      if (!frame || frame.scopes.length === 0) return null;
      return frame.scopes[frame.scopes.length - 1];
    }

    closeScope(scope, checkpoint, line) {
      const frame = this.currentFrame;
      const dead = [];
      for (const obj of scope.objects) {
        if (obj.alive && obj.kind === "stack") {
          obj.markDead("离开作用域");
          dead.push(obj.name);
        }
      }
      if (frame) {
        const idx = frame.scopes.lastIndexOf(scope);
        if (idx >= 0) frame.scopes.splice(idx, 1);
      }
      if (checkpoint && dead.length) {
        this.checkpoint(`离开作用域：${dead.join("、")} 已失效`, line || this.currentLine, [], "scope");
      }
    }

    declare(name, obj, type) {
      const scope = this.currentScope();
      if (!scope) throw new CError("当前没有可用的作用域", this.currentLine);
      scope.vars.set(name, { object: obj, type });
      if (obj.kind === "stack") {
        scope.objects.push(obj);
        if (this.currentFrame) this.currentFrame.objects.push(obj);
      }
      return obj;
    }

    lookup(name) {
      if (this.currentFrame) {
        const scopes = this.currentFrame.scopes;
        for (let i = scopes.length - 1; i >= 0; i--) {
          if (scopes[i].vars.has(name)) return scopes[i].vars.get(name);
        }
      }
      if (this.globals.has(name)) return this.globals.get(name);
      return null;
    }

    /* ----- type/initializer helpers ----- */

    inferArrayCount(type, init) {
      if (!type || type.kind !== "array" || type.count != null || type.countExpr) return type;
      let count = null;
      if (init && init.kind === "Str" && type.of.kind === "char") count = Array.from(init.value).length + 1;
      else if (init && init.kind === "InitList") count = init.items.length;
      if (count == null) throw new CError("数组声明缺少长度，也无法从初始化列表推断", this.currentLine);
      return makeArrayType(type.of, count);
    }

    resolveArraySize(type) {
      if (!type || type.kind !== "array") return type;
      const of = this.resolveArraySize(type.of);
      let count = type.count;
      if (count == null && type.countExpr) {
        const value = this.evalExpr(type.countExpr);
        if (value instanceof Ptr || value instanceof StructValue) {
          throw new CError("数组长度必须是整数", type.countExpr.line || this.currentLine);
        }
        count = this.toInt(value);
        if (count <= 0) {
          throw new CError("变长数组长度必须是正整数", type.countExpr.line || this.currentLine);
        }
        if (count > this.maxVlaElements || this.sizeOf(of) * count > 1024 * 1024) {
          throw new CError(
            `变长数组过大（${count} 个元素，上限 ${this.maxVlaElements} 个且不超过 1 MB）`,
            type.countExpr.line || this.currentLine,
          );
        }
      }
      if (count == null) return of === type.of ? type : { ...type, of };
      if (of === type.of && !type.countExpr) return type;
      return makeArrayType(of, count);
    }

    initializeObject(obj, type, init, label) {
      if (!init) {
        if (obj.type && obj.type.kind === "array" && obj.type.of.kind === "char") {
          obj.stringValue = this.readCStringFromObject(obj, obj.type.count, true);
        }
        return;
      }
      this.initializeAt(obj, 0, type, init, label);
      if (obj.type && obj.type.kind === "array" && obj.type.of.kind === "char") {
        obj.stringValue = this.readCStringFromObject(obj, obj.type.count, true);
      }
    }

    initializeAt(obj, offset, type, init, label) {
      if (type.kind === "array") {
        if (init.kind === "Str" && type.of.kind === "char") {
          const text = init.value;
          for (let i = 0; i < type.count; i++) {
            const code = i < text.length ? text.charCodeAt(i) : 0;
            if (obj.kind === "heap") {
              this.writeAt(obj, offset + i, type.of, code, this.currentLine, `${label}[${i}]`);
            } else {
              const cell = obj.cellAt(offset + i);
              if (cell) cell.value = code;
            }
          }
          return;
        }
        if (init.kind === "InitList") {
          const elemSize = this.sizeOf(type.of);
          for (let i = 0; i < type.count && i < init.items.length; i++) {
            this.initializeAt(obj, offset + i * elemSize, type.of, init.items[i], `${label}[${i}]`);
          }
          return;
        }
        throw new CError(`数组 ${label} 需要使用初始化列表或字符串初始化`, this.currentLine);
      }
      if (type.kind === "struct") {
        if (init.kind === "InitList") {
          const def = this.structDef(type.name);
          for (let i = 0; i < def.fields.length && i < init.items.length; i++) {
            const field = def.fields[i];
            this.initializeAt(obj, offset + field.offset, field.type, init.items[i], `${label}.${field.name}`);
          }
          return;
        }
        const value = this.evalExpr(init);
        if (!(value instanceof StructValue)) throw new CError(`结构体 ${label} 的初始化值类型不匹配`, this.currentLine);
        this.writeAt(obj, offset, type, value, this.currentLine, label);
        return;
      }
      const value = init.kind === "InitList" && init.items.length
        ? this.evalExpr(init.items[0])
        : this.evalExpr(init);
      this.writeAt(obj, offset, type, this.coerce(type, value), this.currentLine, label);
    }

    /* ----- global initialization ----- */

    collectStaticDeclarations(node, out) {
      if (!node) return;
      if (node.kind === "Declaration") {
        for (const decl of node.declarations) if (decl.static) out.push(decl);
        return;
      }
      switch (node.kind) {
        case "Block":
          for (const stmt of node.statements) this.collectStaticDeclarations(stmt, out);
          break;
        case "If":
          this.collectStaticDeclarations(node.then, out);
          this.collectStaticDeclarations(node.otherwise, out);
          break;
        case "While":
          this.collectStaticDeclarations(node.body, out);
          break;
        case "For":
          this.collectStaticDeclarations(node.init, out);
          this.collectStaticDeclarations(node.body, out);
          break;
        default:
          break;
      }
    }

    initStaticLocals() {
      for (const fn of this.program.functions) {
        const statics = [];
        this.collectStaticDeclarations(fn.body, statics);
        for (const decl of statics) {
          let type = this.inferArrayCount(decl.type, decl.init);
          type = this.resolveType(type);
          const key = `${fn.name}:${decl.id}`;
          const name = `${fn.name}::${decl.name}`;
          const obj = this.createObject({
            kind: "static",
            name,
            displayName: name,
            type,
            staticKey: key,
          });
          this.staticLocals.set(key, obj);
          this.currentLine = decl.line;
          this.initializeObject(obj, type, decl.init, decl.name);
          this.checkpoint(`初始化静态局部变量 ${name}`, decl.line, [obj.id], "init");
        }
      }
    }

    initGlobals() {
      this.inGlobalInit = true;
      try {
        for (const decl of this.program.globals) {
          const type = this.inferArrayCount(decl.type, decl.init);
          const obj = this.createObject({
            kind: "static",
            name: decl.name,
            type,
            staticKey: `global:${decl.name}`,
          });
          this.globals.set(decl.name, { object: obj, type });
          this.currentLine = decl.line;
          this.initializeObject(obj, type, decl.init, decl.name);
          this.checkpoint(`初始化静态/全局变量 ${decl.name}`, decl.line, [obj.id], "init");
        }
        this.initStaticLocals();
      } finally {
        this.inGlobalInit = false;
      }
    }

    /* ----- function calls ----- */

    callFunction(fn, args, callLine) {
      if (this.frames.length >= this.maxCallDepth) {
        throw new CError(`函数调用层数超过上限 ${this.maxCallDepth}（可能存在无限递归）`, callLine);
      }
      const frame = this.pushFrame(fn.name, callLine);
      const scope = this.currentScope();
      for (let i = 0; i < fn.params.length; i++) {
        const param = fn.params[i];
        const type = this.resolveType(param.type);
        const obj = this.createObject({
          kind: "stack",
          name: param.name,
          type,
          frameId: frame.id,
          frameName: frame.name,
          scopeId: scope.id,
        });
        this.declare(param.name, obj, type);
        const value = i < args.length ? args[i] : zeroValue(type);
        this.writeAt(obj, 0, type, this.coerce(type, value), callLine, param.name);
      }
      this.checkpoint(`进入 ${fn.name}()`, callLine, frame.objects.map((o) => o.id), "call");

      let result = null;
      let didReturn = false;
      try {
        this.execBlock(fn.body, { newScope: false, endLine: fn.body.endLine });
      } catch (err) {
        if (err instanceof ReturnSignal) {
          result = err.value;
          didReturn = true;
        } else {
          throw err;
        }
      }

      if (didReturn) {
        this.checkpoint(`${fn.name}() 准备返回`, this.currentLine, frame.objects.map((o) => o.id), "return");
      }
      this.popFrame(frame);
      const caller = this.frames[this.frames.length - 1];
      if (
        caller &&
        this.statementToken > 0 &&
        fn.returnType.kind !== "void" &&
        result !== null &&
        result !== undefined
      ) {
        const argText = args.map((arg) => this.valueText(arg)).join(", ");
        const shortArgs = argText.length > 24 ? `${argText.slice(0, 23)}…` : argText;
        this.activeReturnValues.push({
          id: ++this.returnValueSeq,
          token: this.statementToken,
          label: `${fn.name}(${shortArgs})`,
          functionName: fn.name,
          valueText: this.valueText(result),
          typeLabel: typeLabel(fn.returnType),
          callLine,
          caller: caller.name,
          callerFrameId: caller.id,
          callerDepth: caller.depth,
        });
        if (this.activeReturnValues.length > 4) this.activeReturnValues.shift();
      }
      this.checkpoint(
        caller ? `返回 ${caller.name}()` : `${fn.name}() 已返回`,
        callLine,
        [],
        "return",
      );
      return result;
    }

    callBuiltin(name, args, line) {
      switch (name) {
        case "malloc": {
          if (this.inGlobalInit) throw new CError("全局初始化阶段不能调用 malloc", line);
          const size = this.toInt(args[0] || 0);
          if (size <= 0) throw new CError("malloc 的大小必须大于 0", line);
          const obj = this.createHeap(size);
          return new Ptr(obj, 0, makeVoidType());
        }
        case "calloc": {
          if (this.inGlobalInit) throw new CError("全局初始化阶段不能调用 calloc", line);
          const count = Math.max(1, this.toInt(args[0] || 0));
          const size = Math.max(1, this.toInt(args[1] || 0));
          const obj = this.createHeap(count * size);
          return new Ptr(obj, 0, makeVoidType());
        }
        case "free": {
          if (this.inGlobalInit) throw new CError("全局初始化阶段不能调用 free", line);
          const ptr = args[0];
          if (!(ptr instanceof Ptr)) throw new CError("free 需要一个指针参数", line);
          if (ptr.isNull) return 0;
          const obj = ptr.object;
          if (!obj || obj.kind !== "heap" || ptr.offset !== 0) {
            throw new CError("free 只能释放 malloc/calloc 返回的堆内存起始地址", line);
          }
          if (!obj.alive) throw new CError(`${obj.displayName} 已经被释放，不能重复 free`, line);
          obj.markDead("已 free");
          return 0;
        }
        case "printf": {
          const text = this.formatArgs(args, line);
          this.output += text;
          return text.length;
        }
        case "scanf": {
          return this.execScanf(args, line);
        }
        case "getchar": {
          return this.execGetchar(line);
        }
        case "gets": {
          return this.execGets(args, line);
        }
        case "puts": {
          const text = this.cString(args[0], line) + "\n";
          this.output += text;
          return 0;
        }
        case "putchar": {
          const ch = String.fromCharCode(this.toInt(args[0]) & 0xff);
          this.output += ch;
          return ch.charCodeAt(0);
        }
        case "strlen": {
          return this.cString(args[0], line).length;
        }
        case "strcmp": {
          const left = this.cString(args[0], line);
          const right = this.cString(args[1], line);
          const length = Math.min(left.length, right.length);
          for (let i = 0; i < length; i++) {
            const a = left.charCodeAt(i) & 0xff;
            const b = right.charCodeAt(i) & 0xff;
            if (a !== b) return a < b ? -1 : 1;
          }
          if (left.length === right.length) return 0;
          return left.length < right.length ? -1 : 1;
        }
        case "strcpy": {
          const dest = args[0];
          const text = this.cString(args[1], line);
          if (!(dest instanceof Ptr) || dest.isNull) {
            throw new CError("strcpy 需要一个非空目标指针", line);
          }
          const obj = dest.object || this.allObjects.get(dest.objectId);
          if (!obj) throw new CError("strcpy 的目标指针指向未知内存", line);
          if (!obj.alive) throw this.danglingError(obj, line);
          if (obj.kind === "string") throw new CError("strcpy 不能写入字符串常量", line);
          if (dest.offset < 0 || dest.offset >= obj.size) {
            throw new CError("strcpy 的目标指针越界", line);
          }
          if (!dest.pointeeType || dest.pointeeType.kind !== "char") {
            throw new CError("strcpy 的目标必须是 char 指针", line);
          }
          const needed = text.length + 1;
          const capacity = obj.size - dest.offset;
          if (needed > capacity) {
            throw new CError(
              `strcpy 目标缓冲区太小（需要 ${needed} 字节，只有 ${capacity} 字节）`,
              line,
            );
          }
          for (let i = 0; i < needed; i++) {
            const code = i < text.length ? text.charCodeAt(i) & 0xff : 0;
            this.writeAt(obj, dest.offset + i, makeCharType(), code, line);
          }
          return dest;
        }
        case "exit": {
          throw new CError(`程序调用 exit(${this.toInt(args[0] || 0)})`, line, "exit");
        }
        default:
          return undefined;
      }
    }

    cString(value, line) {
      if (!(value instanceof Ptr) || value.isNull) throw new CError("需要非空字符串指针", line);
      const obj = value.object;
      if (!obj || !obj.alive) throw this.danglingError(obj, line);
      if (obj.kind === "heap") {
        let out = "";
        for (let i = value.offset; i < obj.size; i++) {
          const code = obj.bytes[i];
          if (code === 0) return out;
          out += String.fromCharCode(code);
        }
        return out;
      }
      let out = "";
      for (let i = value.offset; i < obj.size; i++) {
        const cell = obj.cellAt(i);
        if (!cell) break;
        const code = Number(cell.value);
        if (code === 0) break;
        out += String.fromCharCode(code);
      }
      return out;
    }

    execGetchar(line) {
      try {
        if (this.stdinPos >= this.stdin.length) {
          if (!this.stdinEof) {
            throw new InputSignal({ line, kind: "getchar", message: "getchar 等待输入" });
          }
          return -1;
        }
        return this.stdin.charCodeAt(this.stdinPos++) & 0xff;
      } catch (err) {
        if (err instanceof InputSignal) {
          this.checkpoint("getchar() 等待输入…", line, [], "input");
        }
        throw err;
      }
    }

    execGets(args, line) {
      try {
        const dest = args[0];
        if (!(dest instanceof Ptr) || dest.isNull) {
          throw new CError("gets 需要一个非空 char 指针", line);
        }
        const obj = dest.object || this.allObjects.get(dest.objectId);
        if (!obj) throw new CError("gets 的目标指针指向未知内存", line);
        if (!obj.alive) throw this.danglingError(obj, line);
        if (obj.kind === "string") throw new CError("gets 不能写入字符串常量", line);
        if (dest.offset < 0 || dest.offset >= obj.size) {
          throw new CError("gets 的目标指针越界", line);
        }
        if (!dest.pointeeType || dest.pointeeType.kind !== "char") {
          throw new CError("gets 的目标必须是 char 指针或 char 数组", line);
        }

        if (this.stdinPos >= this.stdin.length && this.stdinEof) return Ptr.null();
        const newline = this.stdin.indexOf("\n", this.stdinPos);
        if (newline < 0 && !this.stdinEof) {
          throw new InputSignal({ line, kind: "gets", message: "gets 等待输入" });
        }
        const end = newline >= 0 ? newline : this.stdin.length;
        const text = this.stdin.slice(this.stdinPos, end);
        const needed = text.length + 1;
        const capacity = obj.size - dest.offset;
        if (needed > capacity) {
          throw new CError(
            `gets 输入超过目标缓冲区（需要 ${needed} 字节，只有 ${capacity} 字节）`,
            line,
          );
        }

        this.stdinPos = newline >= 0 ? newline + 1 : end;
        for (let i = 0; i < needed; i++) {
          const code = i < text.length ? text.charCodeAt(i) & 0xff : 0;
          this.writeAt(obj, dest.offset + i, makeCharType(), code, line);
        }
        return dest;
      } catch (err) {
        if (err instanceof InputSignal) {
          this.checkpoint("gets() 等待输入…", line, [], "input");
        }
        throw err;
      }
    }

    execScanf(args, line) {
      try {
        return this.scanFormat(args, line);
      } catch (err) {
        if (err instanceof InputSignal) {
          this.checkpoint("scanf 等待输入…", line, [], "input");
        }
        throw err;
      }
    }

    scanFormat(args, line) {
      if (!args.length) throw new CError("scanf 需要格式字符串", line);
      const format = this.cString(args[0], line);
      const input = this.stdin;
      const reader = { pos: this.stdinPos };
      const writes = [];
      let assigned = 0;
      let argIndex = 1;
      let inputFailure = false;
      let stopped = false;

      const requestMore = () => {
        throw new InputSignal({ line, kind: "scanf", format, message: "scanf 等待输入" });
      };
      const skipSpace = () => {
        while (reader.pos < input.length && /\s/.test(input[reader.pos])) reader.pos++;
        if (reader.pos >= input.length) {
          if (!this.stdinEof) requestMore();
          return false;
        }
        return true;
      };
      const needChar = () => {
        if (reader.pos < input.length) return true;
        if (!this.stdinEof) requestMore();
        inputFailure = true;
        return false;
      };
      const targetFor = (ptr, conv) => {
        if (!(ptr instanceof Ptr) || ptr.isNull) {
          throw new CError(`scanf %${conv} 需要一个有效指针`, line);
        }
        const obj = ptr.object || this.allObjects.get(ptr.objectId);
        if (!obj) throw new CError("scanf 的目标指针指向未知内存", line);
        if (!obj.alive) throw this.danglingError(obj, line);
        if (obj.kind === "string") throw new CError("scanf 不能写入字符串常量", line);
        if (ptr.offset < 0 || ptr.offset >= obj.size) {
          throw new CError("scanf 的目标指针越界", line);
        }
        return {
          obj,
          offset: ptr.offset,
          type: ptr.pointeeType || makeVoidType(),
          capacity: obj.size - ptr.offset,
        };
      };
      const queueNumeric = (ptr, conv, value) => {
        const target = targetFor(ptr, conv);
        let type = target.type;
        if (!["int", "char", "float", "double", "longlong"].includes(type.kind)) {
          if (type.kind !== "void") {
            throw new CError(`scanf %${conv} 需要数值指针`, line);
          }
          type = ["f", "F", "e", "E", "g", "G"].includes(conv) ? makeDoubleType() : makeIntType();
        }
        writes.push({
          obj: target.obj,
          offset: target.offset,
          type,
          value: this.coerce(type, value),
        });
      };
      const queueChars = (ptr, conv, chars) => {
        const target = targetFor(ptr, conv);
        if (target.type.kind !== "char") {
          throw new CError(`scanf %${conv} 需要 char 指针或 char 数组`, line);
        }
        if (chars.length > target.capacity) {
          throw new CError(
            `scanf 输入超过目标缓冲区（需要 ${chars.length} 字节，只有 ${target.capacity} 字节）`,
            line,
          );
        }
        for (let k = 0; k < chars.length; k++) {
          writes.push({
            obj: target.obj,
            offset: target.offset + k,
            type: makeCharType(),
            value: this.coerce(makeCharType(), chars[k]),
          });
        }
      };

      let i = 0;
      while (i < format.length && !stopped) {
        const ch = format[i];
        if (/\s/.test(ch)) {
          while (reader.pos < input.length && /\s/.test(input[reader.pos])) reader.pos++;
          if (reader.pos >= input.length) {
            if (!this.stdinEof) requestMore();
            inputFailure = true;
          }
          i++;
          continue;
        }
        if (ch !== "%") {
          if (!needChar()) { stopped = true; break; }
          if (input[reader.pos] !== ch) { stopped = true; break; }
          reader.pos++;
          i++;
          continue;
        }
        if (format[i + 1] === "%") {
          if (!needChar()) { stopped = true; break; }
          if (input[reader.pos] !== "%") { stopped = true; break; }
          reader.pos++;
          i += 2;
          continue;
        }

        let j = i + 1;
        let suppress = false;
        if (format[j] === "*") {
          suppress = true;
          j++;
        }
        let widthText = "";
        while (j < format.length && /[0-9]/.test(format[j])) {
          widthText += format[j++];
        }
        const width = widthText ? parseInt(widthText, 10) : null;
        while (j < format.length && /[hljztL]/.test(format[j])) j++;
        const conv = format[j];
        if (!conv) throw new CError("scanf 格式字符串不完整", line);
        if (!"diuoxXcsfFeEgG".includes(conv)) throw new CError(`scanf 暂不支持 %${conv}`, line);
        let dest = null;
        if (!suppress) {
          if (argIndex >= args.length) throw new CError(`scanf 缺少 %${conv} 对应的指针参数`, line);
          dest = args[argIndex++];
        }
        i = j + 1;

        if (conv === "c") {
          const count = width == null ? 1 : Math.max(1, width);
          if (reader.pos + count > input.length) {
            if (!this.stdinEof) requestMore();
            inputFailure = true;
            stopped = true;
            break;
          }
          if (!suppress) {
            const chars = [];
            for (let k = 0; k < count; k++) chars.push(input.charCodeAt(reader.pos + k));
            if (count === 1) {
              const target = targetFor(dest, conv);
              let type = target.type;
              if (type.kind !== "int" && type.kind !== "char") type = makeCharType();
              writes.push({
                obj: target.obj,
                offset: target.offset,
                type,
                value: this.coerce(type, chars[0]),
              });
            } else {
              queueChars(dest, conv, chars);
            }
            assigned++;
          }
          reader.pos += count;
          continue;
        }

        if (conv === "s") {
          if (!skipSpace()) { inputFailure = true; stopped = true; break; }
          const max = width == null ? Infinity : width;
          let end = reader.pos;
          while (end < input.length && !/\s/.test(input[end]) && end - reader.pos < max) end++;
          if (end === reader.pos) { stopped = true; break; }
          const token = input.slice(reader.pos, end);
          reader.pos = end;
          if (!suppress) {
            const target = targetFor(dest, conv);
            if (target.type.kind !== "char") {
              throw new CError("scanf %s 需要 char 指针或 char 数组", line);
            }
            const chars = [];
            for (let k = 0; k < token.length; k++) chars.push(token.charCodeAt(k));
            chars.push(0);
            if (chars.length > target.capacity) {
              throw new CError(
                `scanf %s 输入超过目标缓冲区（需要 ${chars.length} 字节，只有 ${target.capacity} 字节）`,
                line,
              );
            }
            for (let k = 0; k < chars.length; k++) {
              writes.push({
                obj: target.obj,
                offset: target.offset + k,
                type: makeCharType(),
                value: this.coerce(makeCharType(), chars[k]),
              });
            }
            assigned++;
          }
          continue;
        }

        if ("fFeEgG".includes(conv)) {
          if (!skipSpace()) { inputFailure = true; stopped = true; break; }
          const slice = width == null ? input.slice(reader.pos) : input.slice(reader.pos, reader.pos + width);
          const match = /^[+-]?(?:(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)/.exec(slice);
          if (!match) { stopped = true; break; }
          reader.pos += match[0].length;
          if (!suppress) {
            queueNumeric(dest, conv, new DoubleValue(Number(match[0])));
            assigned++;
          }
          continue;
        }

        let longTarget = false;
        if (!suppress) {
          longTarget = targetFor(dest, conv).type.kind === "longlong";
        }
        if (!skipSpace()) { inputFailure = true; stopped = true; break; }
        const slice = width == null ? input.slice(reader.pos) : input.slice(reader.pos, reader.pos + width);
        let pattern;
        if (conv === "d" || conv === "u") pattern = /^[+-]?[0-9]+/;
        else if (conv === "i") pattern = /^[+-]?(?:0[xX][0-9a-fA-F]+|0[0-7]*|[1-9][0-9]*)/;
        else if (conv === "x" || conv === "X") pattern = /^[+-]?(?:0[xX])?[0-9a-fA-F]+/;
        else pattern = /^[+-]?[0-7]+/;
        const match = pattern.exec(slice);
        if (!match) { stopped = true; break; }
        reader.pos += match[0].length;
        if (!suppress) {
          const token = match[0];
          let sign = 1;
          let body = token;
          if (body[0] === "+" || body[0] === "-") {
            sign = body[0] === "-" ? -1 : 1;
            body = body.slice(1);
          }
          let base = 10;
          if (conv === "i") {
            if (/^0[xX]/.test(body)) {
              base = 16;
              body = body.slice(2);
            } else if (/^0/.test(body)) {
              base = 8;
            }
          } else if (conv === "x" || conv === "X") {
            base = 16;
            if (/^0[xX]/.test(body)) body = body.slice(2);
          } else if (conv === "o") {
            base = 8;
          }
          if (longTarget) {
            if (!body) body = "0";
            let big = base === 16 ? BigInt(`0x${body}`) : base === 8 ? BigInt(`0o${body}`) : BigInt(body);
            if (sign < 0) big = -big;
            queueNumeric(dest, conv, new LongLongValue(big));
          } else {
            if (!body) body = "0";
            let value = parseInt(body, base);
            if (!Number.isFinite(value)) value = 0;
            value *= sign;
            if (conv === "u" || conv === "x" || conv === "X" || conv === "o") value = value >>> 0;
            else value = value | 0;
            queueNumeric(dest, conv, value);
          }
          assigned++;
        }
      }

      this.stdinPos = reader.pos;
      for (const write of writes) {
        this.writeAt(write.obj, write.offset, write.type, write.value, line);
      }
      if (inputFailure && assigned === 0) return -1;
      return assigned;
    }

    formatArgs(args, line) {
      if (!args.length) return "";
      const format = this.cString(args[0], line);
      let ai = 1;
      let out = "";
      let i = 0;
      while (i < format.length) {
        if (format[i] !== "%") {
          out += format[i++];
          continue;
        }
        if (format[i + 1] === "%") {
          out += "%";
          i += 2;
          continue;
        }
        const rest = format.slice(i);
        const match = /^%([-+ 0#]*)(\d+)?(?:\.(\d+))?(?:hh|h|ll|l|z|t|j)?([diuoxXcspfFeEgG])/.exec(rest);
        if (!match) {
          out += "%";
          i++;
          continue;
        }
        const flags = match[1] || "";
        const width = match[2] ? parseInt(match[2], 10) : 0;
        const precision = match[3] != null ? parseInt(match[3], 10) : null;
        const conv = match[4];
        const value = args[ai++];
        let text = "";
        const big = value instanceof LongLongValue ? value.value : null;
        if (conv === "d" || conv === "i") {
          text = big != null ? big.toString(10) : String(this.toInt(value));
        } else if (conv === "u") {
          text = big != null ? BigInt.asUintN(64, big).toString(10) : String(this.toInt(value) >>> 0);
        } else if (conv === "x") {
          text = big != null ? BigInt.asUintN(64, big).toString(16) : (this.toInt(value) >>> 0).toString(16);
        } else if (conv === "X") {
          text = (big != null ? BigInt.asUintN(64, big).toString(16) : (this.toInt(value) >>> 0).toString(16)).toUpperCase();
        } else if (conv === "o") {
          text = big != null ? BigInt.asUintN(64, big).toString(8) : (this.toInt(value) >>> 0).toString(8);
        } else if (conv === "c") {
          text = String.fromCharCode(this.toInt(value) & 0xff);
        } else if (conv === "s") {
          text = value instanceof Ptr && value.isNull ? "(null)" : this.cString(value, line);
        } else if (conv === "p") {
          text = value instanceof Ptr && !value.isNull ? `0x${value.addr.toString(16)}` : "(nil)";
        } else if (conv === "f" || conv === "F") {
          const n = this.toNumber(value);
          text = Number.isFinite(n) ? n.toFixed(precision == null ? 6 : precision) : String(n);
        } else if (conv === "e" || conv === "E") {
          const n = this.toNumber(value);
          text = Number.isFinite(n) ? n.toExponential(precision == null ? 6 : precision) : String(n);
          if (conv === "E") text = text.toUpperCase();
        } else if (conv === "g" || conv === "G") {
          const n = this.toNumber(value);
          text = Number.isFinite(n) ? String(Number(n.toPrecision(precision == null ? 6 : precision))) : String(n);
          if (conv === "G") text = text.toUpperCase();
        }
        if (precision != null && (conv === "s")) text = text.slice(0, precision);
        if (width > text.length) {
          const pad = flags.includes("0") ? "0" : " ";
          if (flags.includes("-")) text = text + pad.repeat(width - text.length);
          else if (flags.includes("0") && /^[+-]?\d/.test(text)) {
            const sign = text[0] === "-" ? "-" : "";
            const body = sign ? text.slice(1) : text;
            text = sign + pad.repeat(width - text.length) + body;
          } else text = pad.repeat(width - text.length) + text;
        }
        out += text;
        i += match[0].length;
      }
      return out;
    }

    /* ----- statements ----- */

    execBlock(block, options = {}) {
      const newScope = options.newScope !== false;
      const scope = newScope ? this.pushScope() : null;
      let normal = true;
      try {
        for (const stmt of block.statements) {
          this.execStatement(stmt);
        }
      } catch (err) {
        normal = false;
        throw err;
      } finally {
        if (scope) {
          this.closeScope(scope, normal && !this.suppressCheckpoint, options.endLine || block.endLine);
        }
      }
    }

    execStatement(stmt) {
      const token = ++this.statementSeq;
      const previousToken = this.statementToken;
      this.statementToken = token;
      try {
        this.execStatementInner(stmt);
      } finally {
        if (this.activeReturnValues.length) {
          this.activeReturnValues = this.activeReturnValues.filter((entry) => entry.token !== token);
        }
        this.statementToken = previousToken;
      }
    }

    execStatementInner(stmt) {
      this.currentLine = stmt.line;
      switch (stmt.kind) {
        case "Empty":
          return;
        case "Block":
          this.execBlock(stmt);
          return;
        case "Declaration":
          this.execDeclaration(stmt);
          return;
        case "ExprStmt":
          this.execExprStatement(stmt);
          return;
        case "If": {
          const cond = this.truthy(this.evalExpr(stmt.cond));
          this.checkpoint(`判断 ${this.condText(stmt.cond)} → ${cond}`, stmt.line, [], "branch");
          if (cond) this.execStatement(stmt.then);
          else if (stmt.otherwise) this.execStatement(stmt.otherwise);
          return;
        }
        case "While": {
          let guard = 0;
          while (true) {
            this.currentLine = stmt.line;
            const cond = this.truthy(this.evalExpr(stmt.cond));
            this.checkpoint(`判断 ${this.condText(stmt.cond)} → ${cond}`, stmt.line, [], "branch");
            if (!cond) break;
            try {
              this.execStatement(stmt.body);
            } catch (err) {
              if (err instanceof BreakSignal) break;
              if (err instanceof ContinueSignal) continue;
              throw err;
            }
            if (++guard > 10000) throw new CError("循环次数过多，可能无法结束", stmt.line);
          }
          return;
        }
        case "For": {
          const scope = this.pushScope();
          let normal = true;
          try {
            if (stmt.init) this.execStatement(stmt.init);
            let guard = 0;
            while (true) {
              this.currentLine = stmt.line;
              let cond = true;
              if (stmt.cond) {
                cond = this.truthy(this.evalExpr(stmt.cond));
                this.checkpoint(`判断 ${this.condText(stmt.cond)} → ${cond}`, stmt.line, [], "branch");
              }
              if (!cond) break;
              try {
                this.execStatement(stmt.body);
              } catch (err) {
                if (err instanceof BreakSignal) break;
                if (!(err instanceof ContinueSignal)) throw err;
              }
              if (stmt.update) this.evalExpr(stmt.update);
              if (++guard > 10000) throw new CError("循环次数过多，可能无法结束", stmt.line);
            }
          } catch (err) {
            normal = false;
            throw err;
          } finally {
            this.closeScope(scope, normal && !this.suppressCheckpoint, stmt.line);
          }
          return;
        }
        case "Return": {
          const value = stmt.expr ? this.evalExpr(stmt.expr) : null;
          this.checkpoint("执行 return 语句", stmt.line, [], "return");
          throw new ReturnSignal(value);
        }
        case "Break":
          throw new BreakSignal();
        case "Continue":
          throw new ContinueSignal();
        default:
          throw new CError(`未知语句 ${stmt.kind}`, stmt.line);
      }
    }

    condText(node) {
      switch (node.kind) {
        case "Var": return node.name;
        case "Num": return String(node.value);
        case "Binary": return `${this.condText(node.left)} ${node.op} ${this.condText(node.right)}`;
        case "Unary": return `${node.op}${this.condText(node.expr)}`;
        default: return "条件";
      }
    }

    execDeclaration(stmt) {
      for (const decl of stmt.declarations) {
        if (!decl.name) throw new CError("变量声明缺少名称", decl.line);
        let type = this.inferArrayCount(decl.type, decl.init);
        type = this.resolveArraySize(type);
        type = this.resolveType(type);
        const frame = this.currentFrame;
        let obj;

        if (decl.static) {
          if (!frame) throw new CError("函数外不能使用函数内静态变量语义", decl.line);
          const key = `${frame.name}:${decl.id}`;
          if (this.staticLocals.has(key)) {
            obj = this.staticLocals.get(key);
          } else {
            obj = this.createObject({
              kind: "static",
              name: `${frame.name}::${decl.name}`,
              displayName: `${frame.name}::${decl.name}`,
              type,
              staticKey: key,
            });
            this.staticLocals.set(key, obj);
            this.declare(decl.name, obj, type);
            this.initializeObject(obj, type, decl.init, decl.name);
          }
          this.declareIfMissing(decl.name, obj, type);
          this.checkpoint(
            `静态局部变量 ${frame.name}::${decl.name}（程序生命周期内只初始化一次）`,
            decl.line,
            [obj.id],
            "decl",
          );
          continue;
        }

        if (!frame) {
          obj = this.createObject({ kind: "static", name: decl.name, type });
          this.globals.set(decl.name, { object: obj, type });
        } else {
          const scope = this.currentScope();
          obj = this.createObject({
            kind: "stack",
            name: decl.name,
            type,
            frameId: frame.id,
            frameName: frame.name,
            scopeId: scope ? scope.id : null,
          });
          this.declare(decl.name, obj, type);
        }
        this.initializeObject(obj, type, decl.init, decl.name);
        const valueText = this.declValueText(obj, type);
        this.checkpoint(
          `在${frame ? "栈" : "静态区"}上创建 ${typeLabel(type)} ${decl.name}${valueText ? ` = ${valueText}` : ""}`,
          decl.line,
          [obj.id],
          "decl",
        );
      }
    }

    declareIfMissing(name, obj, type) {
      const scope = this.currentScope();
      if (scope && !scope.vars.has(name)) scope.vars.set(name, { object: obj, type });
    }

    declValueText(obj, type) {
      if (type.kind === "ptr") {
        const cell = obj.cellList[0];
        if (cell) return this.valueText(cell.value);
      }
      if (["int", "char", "float", "double", "longlong"].includes(type.kind)) {
        const cell = obj.cellList[0];
        if (cell) return this.valueText(cell.value);
      }
      return "";
    }

    execExprStatement(stmt) {
      const callInfo = this.callName(stmt.expr);
      const value = this.evalExpr(stmt.expr);
      let message = `执行 ${this.stmtText(stmt.expr)}`;
      let kind = "exec";
      if (callInfo === "malloc" || callInfo === "calloc") {
        const obj = value instanceof Ptr ? value.object : null;
        if (obj) message = `${callInfo}(${obj.size}) → ${obj.displayName}`;
        kind = "alloc";
      } else if (callInfo === "free") {
        const ptr = this.lastFreed;
        message = ptr ? `free(${ptr.displayName})：堆块已释放，仍指向它的指针变成悬垂指针` : "执行 free";
        kind = "free";
        this.lastFreed = null;
      } else if (callInfo === "printf" || callInfo === "puts" || callInfo === "putchar") {
        message = `输出：${this.lastOutputDelta || ""}`;
        kind = "io";
      }
      this.checkpoint(message, stmt.line, [], kind);
    }

    stmtText(expr) {
      if (!expr) return "表达式";
      if (expr.kind === "Assign") {
        return `${this.exprText(expr.target)} ${expr.op} ${this.exprText(expr.value)}`;
      }
      if (expr.kind === "Call" && expr.callee.kind === "Var") {
        return `${expr.callee.name}(...)`;
      }
      return this.exprText(expr);
    }

    callName(expr) {
      if (expr && expr.kind === "Call" && expr.callee.kind === "Var") return expr.callee.name;
      return null;
    }

    /* ----- expressions ----- */

    evalExpr(expr) {
      switch (expr.kind) {
        case "Num":
          if (expr.isFloat) {
            return new DoubleValue(expr.isFloat32 ? Math.fround(expr.value) : expr.value);
          }
          if (expr.isLongLong) {
            return new LongLongValue(expr.bigValue != null ? expr.bigValue : BigInt(Math.trunc(expr.value)));
          }
          return expr.value | 0;
        case "Char":
          return expr.value & 0xff;
        case "Str": {
          const obj = this.createStringObject(expr.value);
          return new Ptr(obj, 0, makeCharType());
        }
        case "Var": {
          if (expr.name === "NULL") return Ptr.null();
          if (expr.name === "EOF") return -1;
          if (expr.name === "true") return 1;
          if (expr.name === "false") return 0;
          const binding = this.lookup(expr.name);
          if (!binding) throw new CError(`未定义的变量 “${expr.name}”`, expr.line);
          return this.toRValue(this.lvalue(binding.object, 0, binding.type, expr.name));
        }
        case "Unary":
          return this.evalUnary(expr);
        case "Postfix":
          return this.evalPostfix(expr);
        case "Binary":
          return this.evalBinary(expr);
        case "Assign":
          return this.evalAssign(expr);
        case "Ternary":
          return this.truthy(this.evalExpr(expr.cond)) ? this.evalExpr(expr.then) : this.evalExpr(expr.otherwise);
        case "Call":
          return this.evalCall(expr);
        case "Index":
          return this.toRValue(this.lvalueForIndex(expr));
        case "Member":
          return this.toRValue(this.lvalueForMember(expr));
        case "Cast":
          return this.evalCast(expr);
        case "SizeofType":
          return this.sizeOf(expr.type);
        case "SizeofExpr":
          return this.sizeOf(this.staticTypeOf(expr.expr));
        default:
          throw new CError(`未知表达式 ${expr.kind}`, expr.line);
      }
    }

    evalUnary(expr) {
      const op = expr.op;
      if (op === "&") {
        const lv = this.evalLValue(expr.expr);
        return this.pointerToLValue(lv);
      }
      if (op === "*") {
        const ptr = this.evalExpr(expr.expr);
        if (!(ptr instanceof Ptr)) throw new CError("一元 * 需要指针操作数", expr.line);
        return this.toRValue(this.lvalueForPointer(ptr, "*ptr"));
      }
      if (op === "++" || op === "--") {
        const lv = this.evalLValue(expr.expr);
        const old = this.toRValue(lv);
        const next = this.incdec(lv.type, old, op === "++" ? 1 : -1);
        this.writeLValue(lv, next);
        return next;
      }
      const value = this.evalExpr(expr.expr);
      if (op === "!") return this.truthy(value) ? 0 : 1;
      if (op === "+") {
        if (value instanceof Ptr || value instanceof DoubleValue || value instanceof LongLongValue) return value;
        return this.toInt(value);
      }
      if (op === "-") {
        if (value instanceof Ptr) throw new CError("不能对指针使用一元负号", expr.line);
        if (value instanceof DoubleValue) return new DoubleValue(-value.value);
        if (value instanceof LongLongValue) return new LongLongValue(-value.value);
        return -this.toInt(value);
      }
      if (op === "~") {
        if (value instanceof LongLongValue) return new LongLongValue(~value.value);
        return ~this.toInt(value);
      }
      throw new CError(`未知一元运算符 ${op}`, expr.line);
    }

    evalPostfix(expr) {
      const lv = this.evalLValue(expr.expr);
      const old = this.toRValue(lv);
      const next = this.incdec(lv.type, old, expr.op === "++" ? 1 : -1);
      this.writeLValue(lv, next);
      return old;
    }

    incdec(type, value, delta) {
      if (type.kind === "ptr") {
        return this.pointerAdd(value, delta);
      }
      if (type.kind === "double") {
        return new DoubleValue(this.toNumber(value) + delta);
      }
      if (type.kind === "float") {
        return new DoubleValue(Math.fround(this.toNumber(value) + delta));
      }
      if (type.kind === "longlong") {
        const big = value instanceof LongLongValue ? value.value : BigInt(Math.trunc(this.toNumber(value)));
        return new LongLongValue(big + BigInt(delta));
      }
      const n = this.toInt(value) + delta;
      return type.kind === "char" ? n & 0xff : n | 0;
    }

    evalBinary(expr) {
      const op = expr.op;
      if (op === "&&") {
        const left = this.evalExpr(expr.left);
        if (!this.truthy(left)) return 0;
        return this.truthy(this.evalExpr(expr.right)) ? 1 : 0;
      }
      if (op === "||") {
        const left = this.evalExpr(expr.left);
        if (this.truthy(left)) return 1;
        return this.truthy(this.evalExpr(expr.right)) ? 1 : 0;
      }
      if (op === ",") {
        this.evalExpr(expr.left);
        return this.evalExpr(expr.right);
      }
      const left = this.evalExpr(expr.left);
      const right = this.evalExpr(expr.right);

      if (left instanceof Ptr || right instanceof Ptr) {
        return this.pointerBinary(op, left, right, expr.line);
      }
      if (left instanceof DoubleValue || right instanceof DoubleValue) {
        return this.evalDoubleBinary(op, left, right, expr.line);
      }
      if (left instanceof LongLongValue || right instanceof LongLongValue) {
        return this.evalLongLongBinary(op, left, right, expr.line);
      }
      const a = this.toInt(left);
      const b = this.toInt(right);
      switch (op) {
        case "+": return (a + b) | 0;
        case "-": return (a - b) | 0;
        case "*": return Math.imul(a, b);
        case "/":
          if (b === 0) throw new CError("整数除以零", expr.line);
          return Math.trunc(a / b) | 0;
        case "%":
          if (b === 0) throw new CError("整数取模零", expr.line);
          return (a % b) | 0;
        case "<<": return (a << b) | 0;
        case ">>": return (a >> b) | 0;
        case "&": return a & b;
        case "|": return a | b;
        case "^": return a ^ b;
        case "==": return a === b ? 1 : 0;
        case "!=": return a !== b ? 1 : 0;
        case "<": return a < b ? 1 : 0;
        case ">": return a > b ? 1 : 0;
        case "<=": return a <= b ? 1 : 0;
        case ">=": return a >= b ? 1 : 0;
        default: throw new CError(`未知二元运算符 ${op}`, expr.line);
      }
    }

    evalDoubleBinary(op, left, right, line) {
      const a = this.toNumber(left);
      const b = this.toNumber(right);
      switch (op) {
        case "+": return new DoubleValue(a + b);
        case "-": return new DoubleValue(a - b);
        case "*": return new DoubleValue(a * b);
        case "/": return new DoubleValue(a / b);
        case "==": return a === b ? 1 : 0;
        case "!=": return a !== b ? 1 : 0;
        case "<": return a < b ? 1 : 0;
        case ">": return a > b ? 1 : 0;
        case "<=": return a <= b ? 1 : 0;
        case ">=": return a >= b ? 1 : 0;
        case "%": throw new CError("浮点数不支持取模运算", line);
        default: throw new CError(`浮点数不支持 ${op} 运算`, line);
      }
    }

    toBigInt(value) {
      if (value instanceof LongLongValue) return value.value;
      if (value instanceof DoubleValue) return BigInt(Math.trunc(value.value));
      if (value instanceof Ptr || value instanceof StructValue) {
        throw new CError("不能把该值转换为 long long", this.currentLine);
      }
      return BigInt(Math.trunc(Number(value)));
    }

    evalLongLongBinary(op, left, right, line) {
      const a = this.toBigInt(left);
      const b = this.toBigInt(right);
      switch (op) {
        case "+": return new LongLongValue(a + b);
        case "-": return new LongLongValue(a - b);
        case "*": return new LongLongValue(a * b);
        case "/":
          if (b === 0n) throw new CError("整数除以零", line);
          return new LongLongValue(a / b);
        case "%":
          if (b === 0n) throw new CError("整数取模零", line);
          return new LongLongValue(a % b);
        case "<<": return new LongLongValue(a << b);
        case ">>": return new LongLongValue(a >> b);
        case "&": return new LongLongValue(a & b);
        case "|": return new LongLongValue(a | b);
        case "^": return new LongLongValue(a ^ b);
        case "==": return a === b ? 1 : 0;
        case "!=": return a !== b ? 1 : 0;
        case "<": return a < b ? 1 : 0;
        case ">": return a > b ? 1 : 0;
        case "<=": return a <= b ? 1 : 0;
        case ">=": return a >= b ? 1 : 0;
        default: throw new CError(`long long 不支持 ${op} 运算`, line);
      }
    }

    pointerBinary(op, left, right, line) {
      if (op === "==" || op === "!=") {
        const a = left instanceof Ptr ? left.addr : (left === 0 ? 0 : null);
        const b = right instanceof Ptr ? right.addr : (right === 0 ? 0 : null);
        if (a == null || b == null) throw new CError("指针只能与空指针或另一指针比较", line);
        return op === "==" ? (a === b ? 1 : 0) : (a !== b ? 1 : 0);
      }
      if (op === "+") {
        if (left instanceof Ptr && !(right instanceof Ptr)) return this.pointerAdd(left, this.toInt(right));
        if (right instanceof Ptr && !(left instanceof Ptr)) return this.pointerAdd(right, this.toInt(left));
      }
      if (op === "-") {
        if (left instanceof Ptr && !(right instanceof Ptr)) return this.pointerAdd(left, -this.toInt(right));
        if (left instanceof Ptr && right instanceof Ptr) {
          if (left.objectId !== right.objectId) throw new CError("不能相减两个不同内存块中的指针", line);
          const size = Math.max(1, this.sizeOf(left.pointeeType));
          return Math.trunc((left.addr - right.addr) / size);
        }
      }
      if (["<", ">", "<=", ">="].includes(op)) {
        if (left instanceof Ptr && right instanceof Ptr) {
          return op === "<" ? (left.addr < right.addr ? 1 : 0)
            : op === ">" ? (left.addr > right.addr ? 1 : 0)
              : op === "<=" ? (left.addr <= right.addr ? 1 : 0)
                : (left.addr >= right.addr ? 1 : 0);
        }
      }
      throw new CError(`指针不支持 ${op} 运算`, line);
    }

    evalAssign(expr) {
      const lv = this.evalLValue(expr.target);
      let value;
      if (expr.op === "=") {
        value = this.evalExpr(expr.value);
      } else {
        const old = this.toRValue(lv);
        const rhs = this.evalExpr(expr.value);
        const baseOp = expr.op.slice(0, -1);
        if (old instanceof Ptr) {
          if (baseOp === "+") value = this.pointerAdd(old, this.toInt(rhs));
          else if (baseOp === "-") value = this.pointerAdd(old, -this.toInt(rhs));
          else throw new CError(`指针不支持 ${expr.op}`, expr.line);
        } else if (lv.type.kind === "double" || lv.type.kind === "float") {
          const a = this.toNumber(old);
          const b = this.toNumber(rhs);
          const round = (n) => (lv.type.kind === "float" ? Math.fround(n) : n);
          if (baseOp === "+") value = new DoubleValue(round(a + b));
          else if (baseOp === "-") value = new DoubleValue(round(a - b));
          else if (baseOp === "*") value = new DoubleValue(round(a * b));
          else if (baseOp === "/") value = new DoubleValue(round(a / b));
          else throw new CError(`double 不支持 ${expr.op}`, expr.line);
        } else if (lv.type.kind === "longlong") {
          const a = this.toBigInt(old);
          const b = this.toBigInt(rhs);
          if (baseOp === "+") value = new LongLongValue(a + b);
          else if (baseOp === "-") value = new LongLongValue(a - b);
          else if (baseOp === "*") value = new LongLongValue(a * b);
          else if (baseOp === "/") {
            if (b === 0n) throw new CError("整数除以零", expr.line);
            value = new LongLongValue(a / b);
          } else if (baseOp === "%") {
            if (b === 0n) throw new CError("整数取模零", expr.line);
            value = new LongLongValue(a % b);
          } else if (baseOp === "&") value = new LongLongValue(a & b);
          else if (baseOp === "|") value = new LongLongValue(a | b);
          else if (baseOp === "^") value = new LongLongValue(a ^ b);
          else if (baseOp === "<<") value = new LongLongValue(a << b);
          else if (baseOp === ">>") value = new LongLongValue(a >> b);
          else throw new CError(`long long 不支持 ${expr.op}`, expr.line);
        } else {
          const a = this.toInt(old);
          const b = this.toInt(rhs);
          switch (baseOp) {
            case "+": value = (a + b) | 0; break;
            case "-": value = (a - b) | 0; break;
            case "*": value = Math.imul(a, b); break;
            case "/":
              if (b === 0) throw new CError("整数除以零", expr.line);
              value = Math.trunc(a / b) | 0;
              break;
            case "%":
              if (b === 0) throw new CError("整数取模零", expr.line);
              value = (a % b) | 0;
              break;
            case "&": value = a & b; break;
            case "|": value = a | b; break;
            case "^": value = a ^ b; break;
            case "<<": value = (a << b) | 0; break;
            case ">>": value = (a >> b) | 0; break;
            default: throw new CError(`未知赋值运算符 ${expr.op}`, expr.line);
          }
        }
      }
      return this.writeLValue(lv, value);
    }

    evalCall(expr) {
      if (expr.callee.kind !== "Var") {
        throw new CError("当前只支持按名称调用函数", expr.line);
      }
      const name = expr.callee.name;
      const args = expr.args.map((arg) => this.evalExpr(arg));
      this.currentLine = expr.line;
      if (["malloc", "calloc", "free", "printf", "scanf", "getchar", "gets", "puts", "putchar", "strlen", "strcmp", "strcpy", "exit"].includes(name)) {
        const previousOutput = this.output.length;
        this.lastOutputDelta = "";
        this.lastFreed = null;
        const result = this.callBuiltin(name, args, expr.line);
        if (this.output.length > previousOutput) {
          this.lastOutputDelta = this.output.slice(previousOutput).replace(/\n/g, "\\n");
        }
        if (name === "free" && args[0] instanceof Ptr && !args[0].isNull) {
          this.lastFreed = args[0].object;
        }
        return result;
      }
      const fn = this.functions.get(name);
      if (!fn) throw new CError(`未定义的函数 “${name}”`, expr.line);
      if (fn.params.length !== args.length) {
        throw new CError(`${name} 需要 ${fn.params.length} 个参数，实际传入 ${args.length} 个`, expr.line);
      }
      return this.callFunction(fn, args, expr.line);
    }

    evalCast(expr) {
      const type = this.resolveType(expr.type);
      const value = this.evalExpr(expr.expr);
      if (type.kind === "ptr") {
        if (value instanceof Ptr) return value.retype(type.to);
        if (typeof value === "number" && value === 0) return Ptr.null();
        throw new CError("只支持指针与空指针之间的显式转换", expr.line);
      }
      if (type.kind === "int") return this.toInt(value);
      if (type.kind === "char") return this.toInt(value) & 0xff;
      if (type.kind === "double") {
        if (value instanceof Ptr) throw new CError("不支持把指针转换为 double", expr.line);
        return new DoubleValue(this.toNumber(value));
      }
      if (type.kind === "float") {
        if (value instanceof Ptr) throw new CError("不支持把指针转换为 float", expr.line);
        return new DoubleValue(Math.fround(this.toNumber(value)));
      }
      if (type.kind === "longlong") {
        return new LongLongValue(this.toBigInt(value));
      }
      if (type.kind === "void") return value;
      throw new CError(`不支持转换为 ${typeLabel(type)}`, expr.line);
    }

    evalLValue(expr) {
      switch (expr.kind) {
        case "Var": {
          const binding = this.lookup(expr.name);
          if (!binding) throw new CError(`未定义的变量 “${expr.name}”`, expr.line);
          return this.lvalue(binding.object, 0, binding.type, expr.name);
        }
        case "Unary": {
          if (expr.op === "*") {
            const ptr = this.evalExpr(expr.expr);
            if (!(ptr instanceof Ptr)) throw new CError("一元 * 需要指针操作数", expr.line);
            return this.lvalueForPointer(ptr, `*${this.exprText(expr.expr)}`);
          }
          break;
        }
        case "Index":
          return this.lvalueForIndex(expr);
        case "Member":
          return this.lvalueForMember(expr);
        default:
          break;
      }
      throw new CError("赋值或取地址的目标必须是可修改的内存位置", expr.line);
    }

    lvalueForIndex(expr) {
      const base = this.evalExpr(expr.base);
      const index = this.toInt(this.evalExpr(expr.index));
      let ptr;
      if (base instanceof Ptr) ptr = base;
      else throw new CError("下标访问需要数组或指针", expr.line);
      if (ptr.isNull) throw new CError("不能对空指针做下标访问", expr.line);
      const elemSize = this.sizeOf(ptr.pointeeType);
      const target = new Ptr(ptr.object, ptr.offset + index * elemSize, ptr.pointeeType);
      return this.lvalueForPointer(target, `${this.exprText(expr.base)}[${index}]`);
    }

    lvalueForMember(expr) {
      let baseLv;
      if (expr.arrow) {
        const ptr = this.evalExpr(expr.base);
        if (!(ptr instanceof Ptr)) throw new CError("-> 左侧需要结构体指针", expr.line);
        baseLv = this.lvalueForPointer(ptr, this.exprText(expr.base));
      } else {
        baseLv = this.evalLValue(expr.base);
      }
      if (baseLv.type.kind !== "struct") throw new CError("成员访问需要结构体", expr.line);
      const def = this.structDef(baseLv.type.name);
      const field = def.fields.find((f) => f.name === expr.field);
      if (!field) throw new CError(`struct ${baseLv.type.name} 没有字段 ${expr.field}`, expr.line);
      return this.lvalue(
        baseLv.object,
        baseLv.offset + field.offset,
        field.type,
        `${this.exprText(expr.base)}${expr.arrow ? "->" : "."}${expr.field}`,
      );
    }

    exprText(expr) {
      if (!expr) return "";
      switch (expr.kind) {
        case "Var": return expr.name;
        case "Num": return String(expr.value);
        case "Str": return JSON.stringify(expr.value);
        case "Index": return `${this.exprText(expr.base)}[${this.exprText(expr.index)}]`;
        case "Member": return `${this.exprText(expr.base)}${expr.arrow ? "->" : "."}${expr.field}`;
        case "Unary": return `${expr.op}${this.exprText(expr.expr)}`;
        case "Postfix": return `${this.exprText(expr.expr)}${expr.op}`;
        case "Binary": return `${this.exprText(expr.left)} ${expr.op} ${this.exprText(expr.right)}`;
        case "Assign": return `${this.exprText(expr.target)} ${expr.op} ${this.exprText(expr.value)}`;
        case "Ternary": return `${this.exprText(expr.cond)} ? ... : ...`;
        case "Cast": return `(${typeLabel(expr.type)})${this.exprText(expr.expr)}`;
        case "SizeofType": return `sizeof(${typeLabel(expr.type)})`;
        case "SizeofExpr": return `sizeof(${this.exprText(expr.expr)})`;
        case "Call": return `${this.exprText(expr.callee)}(...)`;
        default: return "表达式";
      }
    }

    staticTypeOf(expr) {
      switch (expr.kind) {
        case "Num":
          if (expr.isFloat32) return makeFloatType();
          if (expr.isFloat) return makeDoubleType();
          if (expr.isLongLong) return makeLongLongType();
          return makeIntType();
        case "Var": {
          const binding = this.lookup(expr.name);
          if (!binding) throw new CError(`未定义的变量 “${expr.name}”`, expr.line);
          return binding.type;
        }
        case "Index": {
          const baseType = this.staticTypeOf(expr.base);
          return baseType.kind === "array" ? baseType.of : (baseType.kind === "ptr" ? baseType.to : makeIntType());
        }
        case "Member": {
          const bt = this.staticTypeOf(expr.base);
          const st = expr.arrow && bt.kind === "ptr" ? bt.to : bt;
          if (st.kind !== "struct") throw new CError("成员访问需要结构体", expr.line);
          const def = this.structDef(st.name);
          const field = def.fields.find((f) => f.name === expr.field);
          if (!field) throw new CError(`struct ${st.name} 没有字段 ${expr.field}`, expr.line);
          return field.type;
        }
        case "Unary":
          if (expr.op === "*") {
            const t = this.staticTypeOf(expr.expr);
            if (t.kind !== "ptr") throw new CError("* 需要指针", expr.line);
            return t.to;
          }
          if (expr.op === "&") return makePtrType(this.staticTypeOf(expr.expr));
          if (expr.op === "+" || expr.op === "-") return this.staticTypeOf(expr.expr);
          return makeIntType();
        case "Cast": return expr.type;
        case "Call": {
          if (expr.callee.kind === "Var") {
            const fn = this.functions.get(expr.callee.name);
            if (fn) return fn.returnType;
          }
          return makeIntType();
        }
        case "Str": return makeArrayType(makeCharType(), Array.from(expr.value).length + 1);
        default: return makeIntType();
      }
    }

    /* ----- snapshots ----- */

    checkpoint(message, line, focus, kind, force) {
      if (!force && this.steps.length >= this.maxSteps) {
        this.limitHit = true;
        throw new CError(`执行步数超过 ${this.maxSteps} 步，已停止（可能存在死循环）`, line, "limit");
      }
      this.currentLine = line || this.currentLine;
      const snapshot = this.capture(message, line, focus, kind);
      this.steps.push(snapshot);
      this.lastSnapshot = snapshot;
      return snapshot;
    }

    valueText(value) {
      if (value instanceof DoubleValue) return String(value.value);
      if (value instanceof LongLongValue) return value.value.toString();
      if (value instanceof Ptr) {
        if (value.isNull) return "NULL";
        const obj = value.object;
        if (!obj) return "0x?";
        if (!obj.alive) return `→ ${obj.name} (已失效)`;
        return `→ ${obj.kind === "heap" ? obj.displayName : obj.name}`;
      }
      if (typeof value === "number") return String(value);
      if (value instanceof StructValue) return `{ ${typeLabel(value.type)} }`;
      return String(value);
    }

    charText(code) {
      const n = Number(code) & 0xff;
      if (n === 0) return "'\\0'";
      if (n === 10) return "'\\n'";
      if (n === 9) return "'\\t'";
      if (n === 13) return "'\\r'";
      if (n >= 32 && n < 127) return `'${String.fromCharCode(n)}'`;
      return `0x${n.toString(16).padStart(2, "0")}`;
    }

    capture(message, line, focus, kind) {
      const visiblePointerCells = [];
      const seenSources = new Set();

      const scanObject = (obj) => {
        if (!obj || !obj.alive) return;
        for (const cell of obj.cellList) {
          if (cell.value instanceof Ptr && !cell.value.isNull) {
            const key = `${obj.id}:${cell.offset}`;
            if (seenSources.has(key)) continue;
            seenSources.add(key);
            visiblePointerCells.push({
              key,
              object: obj,
              offset: cell.offset,
              label: cell.label,
              type: cell.type,
              value: cell.value,
            });
          }
        }
        if (obj.kind === "heap" && obj.alive) {
          for (const [offset, view] of obj.views.entries()) {
            if (view.value instanceof Ptr && !view.value.isNull) {
              const key = `${obj.id}:${offset}`;
              if (seenSources.has(key)) continue;
              seenSources.add(key);
              visiblePointerCells.push({
                key,
                object: obj,
                offset,
                label: view.label,
                type: view.type,
                value: view.value,
              });
            }
          }
        }
      };

      // live named objects
      for (const obj of this.staticObjects) scanObject(obj);
      for (const frame of this.frames) {
        for (const obj of frame.objects) scanObject(obj);
      }
      for (const obj of this.heapObjects) scanObject(obj);

      // Sort before assigning colours so the same arrows keep the same colours.
      visiblePointerCells.sort((a, b) => {
        const region = (o) => (o.object.kind === "static" || o.object.kind === "string" ? 0 : o.object.kind === "stack" ? 1 : 2);
        const r = region(a) - region(b);
        if (r) return r;
        return (a.object.createdAt - b.object.createdAt) || (a.offset - b.offset);
      });

      // Which objects must be shown?
      const targetIds = new Set();
      for (const p of visiblePointerCells) if (p.value.object) targetIds.add(p.value.objectId);

      const visibleStatic = [];
      for (const obj of this.staticObjects) {
        if (!obj.alive) continue;
        if (!obj.hidden || targetIds.has(obj.id)) visibleStatic.push(obj);
      }

      const frames = this.frames.map((frame) => {
        const vars = frame.objects.filter((o) => o.alive && o.kind === "stack");
        return {
          id: frame.id,
          name: frame.name,
          depth: frame.depth,
          callLine: frame.callLine,
          vars,
        };
      });

      const ghosts = [];
      for (const p of visiblePointerCells) {
        const target = p.value.object;
        if (target && !target.alive && target.kind !== "heap") {
          if (!ghosts.includes(target)) ghosts.push(target);
        }
      }

      const heap = this.heapObjects.slice(-40);

      // Serialize pointer records.
      const pointers = visiblePointerCells.map((p, i) => {
        const target = p.value.object;
        const dangling = !target || !target.alive;
        let reason = null;
        if (!target) reason = "目标内存不存在";
        else if (!target.alive) reason = target.kind === "heap" ? "目标堆块已 free" : "目标栈变量已离开作用域";
        const color = dangling ? "#dc2626" : accentForObject(target);
        let targetLabel = "未知";
        if (target) {
          if (target.kind === "heap") {
            const view = target.views.get(p.value.offset);
            targetLabel = target.displayName;
            if (p.value.offset !== 0 && view && view.label) targetLabel += ` · ${view.label}`;
            else if (p.value.offset !== 0) targetLabel += ` +${p.value.offset}`;
          } else if (target.kind === "string") {
            targetLabel = "字符串常量";
          } else {
            const cell = target.cellAt(p.value.offset);
            targetLabel = cell ? cell.label : target.name;
          }
        }
        return {
          key: p.key,
          index: i,
          name: p.label,
          typeLabel: typeLabel(p.type),
          color,
          dangling,
          reason,
          address: p.value.isNull ? "NULL" : `0x${p.value.addr.toString(16)}`,
          source: {
            objectId: p.object.id,
            offset: p.offset,
            region: p.object.kind,
          },
          target: target ? {
            objectId: target.id,
            offset: p.value.offset,
            label: targetLabel,
            region: target.kind,
            alive: target.alive,
          } : null,
          valueText: `${p.label} → ${targetLabel}${dangling ? "（悬垂）" : ""}`,
        };
      });

      const pointerBySource = new Map();
      for (const p of pointers) pointerBySource.set(p.key, p);

      const serializeObj = (obj, requestedKind) => {
        const isHeap = obj.kind === "heap";
        const cells = [];
        if (isHeap) {
          const views = Array.from(obj.views.values()).sort((a, b) => a.offset - b.offset);
          for (const view of views) {
            const key = `${obj.id}:${view.offset}`;
            const ptr = pointerBySource.get(key);
            const pointerText = ptr
              ? `→ ${ptr.target ? ptr.target.label : "未知"}${ptr.dangling ? "（已失效）" : ""}`
              : (view.type.kind === "char" ? this.charText(view.value) : this.valueText(view.value));
            cells.push({
              offset: view.offset,
              label: view.label || (view.type.kind === "ptr" ? "ptr" : typeLabel(view.type)),
              typeLabel: typeLabel(view.type),
              typeColor: TYPE_COLORS[view.type.kind] || "#cbd5e1",
              valueText: pointerText,
              isPointer: view.value instanceof Ptr,
              pointerColor: ptr ? ptr.color : null,
              pointerKey: ptr ? ptr.key : null,
            });
          }
          if (!views.length) {
            let hex = "";
            for (let i = 0; i < Math.min(obj.size, 12); i++) {
              hex += obj.bytes[i].toString(16).padStart(2, "0") + " ";
            }
            cells.push({
              offset: 0,
              label: "raw bytes",
              typeLabel: "未写入",
              typeColor: "#94a3b8",
              valueText: hex.trim() + (obj.size > 12 ? " …" : ""),
              isPointer: false,
              pointerColor: null,
              pointerKey: null,
              raw: true,
            });
          }
        } else {
          for (const cell of obj.cellList) {
            const key = `${obj.id}:${cell.offset}`;
            const ptr = pointerBySource.get(key);
            const pointerText = ptr
              ? `→ ${ptr.target ? ptr.target.label : "未知"}${ptr.dangling ? "（已失效）" : ""}`
              : (cell.type.kind === "char" ? this.charText(cell.value) : this.valueText(cell.value));
            cells.push({
              offset: cell.offset,
              label: cell.label,
              typeLabel: typeLabel(cell.type),
              typeColor: TYPE_COLORS[cell.type.kind] || "#cbd5e1",
              valueText: pointerText,
              isPointer: cell.value instanceof Ptr,
              pointerColor: ptr ? ptr.color : null,
              pointerKey: ptr ? ptr.key : null,
            });
          }
        }
        const isCharArray = !isHeap && obj.type && obj.type.kind === "array" && obj.type.of.kind === "char";
        const isScalarArray = !isHeap && obj.type && obj.type.kind === "array" &&
          ["int", "char", "ptr", "float", "double", "longlong"].includes(obj.type.of.kind);
        return {
          id: obj.id,
          kind: requestedKind || obj.kind,
          name: obj.name,
          displayName: obj.displayName,
          typeLabel: obj.type ? typeLabel(obj.type) : `malloc(${obj.size})`,
          addr: obj.addr,
          addrText: `0x${obj.addr.toString(16)}`,
          size: obj.size,
          alive: obj.alive,
          freedReason: obj.freedReason,
          frameId: obj.frameId,
          frameName: obj.frameName,
          isCharArray,
          isScalarArray,
          stringValue: isCharArray ? obj.stringValue : null,
          accentColor: (!obj.alive || requestedKind === "ghost") ? "#dc2626" : accentForObject(obj),
          cells,
          allocIndex: obj.allocIndex,
        };
      };

      const staticSnap = visibleStatic.map((o) => serializeObj(o));
      const frameSnap = frames.map((f) => ({
        id: f.id,
        name: f.name,
        depth: f.depth,
        callLine: f.callLine,
        vars: f.vars.map((o) => serializeObj(o)),
      }));
      const ghostSnap = ghosts.map((o) => serializeObj(o, "ghost"));
      const heapSnap = heap.map((o) => serializeObj(o));

      const focused = new Set(focus || []);
      return {
        index: this.steps.length,
        message,
        line: line || this.currentLine,
        kind: kind || "exec",
        focus: Array.from(focused),
        callStack: this.frames.map((f) => ({ id: f.id, name: f.name, depth: f.depth, callLine: f.callLine })),
        static: staticSnap,
        frames: frameSnap,
        ghost: ghostSnap,
        heap: heapSnap,
        pointers,
        returnValues: this.activeReturnValues.map(({ token, ...entry }) => entry),
        output: this.output,
        error: this.error ? { message: this.error.message, line: this.error.line, kind: this.error.kind } : null,
      };
    }

    /* ----- top-level run ----- */

    run(source) {
      this.reset();
      this.source = source;
      let program;
      try {
        program = new Parser(source).parse();
      } catch (err) {
        const e = err instanceof CError ? err : new CError(err.message, 0, "parse");
        this.error = { message: e.message, line: e.line, kind: "parse", col: e.col || 0 };
        return { ok: false, error: this.error, trace: [], output: "" };
      }

      this.program = program;
      this.structs = program.structs;
      this.functions = new Map(program.functions.map((f) => [f.name, f]));
      this.prototypes = new Map(program.prototypes.map((f) => [f.name, f]));
      for (const def of program.structs.values()) {
        if (!def.complete) continue;
        if (def.size == null) {
          // Resolve sizes lazily, but do it now so errors surface early.
          try { this.resolveStruct(makeStructType(def.name)); } catch (err) {
            const e = err instanceof CError ? err : new CError(err.message, 0, "parse");
            this.error = { message: e.message, line: e.line, kind: "parse" };
            return { ok: false, error: this.error, trace: [], output: "" };
          }
        }
      }

      try {
        this.checkpoint("准备执行程序", 1, [], "init");
        this.initGlobals();
        const main = this.functions.get("main");
        if (!main) throw new CError("没有找到 main() 函数", 1);
        if (main.params.length > 0) throw new CError("当前只支持无参数的 main()", main.line);
        const ret = this.callFunction(main, [], main.line);
        const lastLine = source.split("\n").length;
        this.checkpoint(
          `程序结束${ret !== null && ret !== undefined ? `（main 返回 ${ret}）` : ""}`,
          lastLine,
          [],
          "end",
        );
        return { ok: true, trace: this.steps, output: this.output, error: null };
      } catch (err) {
        if (err instanceof InputSignal) {
          return {
            ok: false,
            error: null,
            pendingInput: err.request,
            trace: this.steps,
            output: this.output,
          };
        }
        let e = err;
        if (!(e instanceof CError)) {
          e = new CError(e && e.message ? e.message : String(e), this.currentLine, "runtime");
        }
        this.error = { message: e.message, line: e.line || this.currentLine, kind: e.kind || "runtime" };
        try {
          this.checkpoint(`运行出错：${this.error.message}`, this.error.line, [], "error", true);
        } catch (ignored) {
          // If even the error snapshot exceeds the cap, keep the previous trace.
        }
        return { ok: false, error: this.error, trace: this.steps, output: this.output };
      }
    }
  }

  /* -----------------------------------------------------------------------
   *  Public API
   * --------------------------------------------------------------------- */

  const api = {
    VERSION,
    Parser,
    Interpreter,
    CError,
    ParseError,
    Ptr,
    typeLabel,
    run(source, options) {
      return new Interpreter(options).run(source);
    },
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.CMemory = api;
})(typeof window !== "undefined" ? window : globalThis);

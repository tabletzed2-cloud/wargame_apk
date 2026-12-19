'use strict';
// Legacy function-extraction bridge. Parse JavaScript rather than counting braces
// in strings/comments/regexes. Reject duplicate globals instead of testing a
// different declaration from the one the browser executes.
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');
const ROOT = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const trees = new Map();
const nestedTrees = new Map();
function declarations(source) {
    if (trees.has(source)) return trees.get(source);
    const chunks = [];
    if (/^\s*<!doctype html/i.test(source)) {
        const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
        let m;
        while ((m = re.exec(source))) chunks.push({code:m[1], offset:m.index + m[0].indexOf('>') + 1});
    } else chunks.push({code:source, offset:0});
    const found = new Map(), nested = new Map();
    for (const {code, offset} of chunks) {
        const ast = acorn.parse(code, {ecmaVersion:'latest', sourceType:'script', allowReturnOutsideFunction:true});
        function visit(node, depth) {
            if (!node || typeof node !== 'object') return;
            if (node.type === 'FunctionDeclaration' || node.type === 'VariableDeclaration') {
                const names = node.type === 'FunctionDeclaration' ? [node.id.name] :
                    node.declarations.filter(d => d.id.type === 'Identifier').map(d => d.id.name);
                for (const name of names) {
                    if (!nested.has(name)) nested.set(name, []);
                    nested.get(name).push({node, depth, start:offset + node.start, end:offset + node.end});
                }
            }
            for (const value of Object.values(node)) {
                if (Array.isArray(value)) value.forEach(child => visit(child, depth + 1));
                else if (value && typeof value === 'object') visit(value, depth + 1);
            }
        }
        visit(ast, 0);
        for (const node of ast.body) {
            if (node.type === 'FunctionDeclaration') add(node.id.name, node);
            if (node.type === 'VariableDeclaration') {
                for (const item of node.declarations) if (item.id.type === 'Identifier') add(item.id.name, node);
            }
        }
        function add(name, node) {
            if (!found.has(name)) found.set(name, []);
            found.get(name).push({node, start:offset + node.start, end:offset + node.end});
        }
    }
    trees.set(source, found);
    nestedTrees.set(source, nested);
    return found;
}
function candidates(source, name, type) {
    const top = (declarations(source).get(name) || []).filter(d => d.node.type === type);
    if (top.length) return top;
    const nested = (nestedTrees.get(source).get(name) || []).filter(d => d.node.type === type);
    const shallowest = Math.min(...nested.map(d => d.depth));
    return nested.filter(d => d.depth === shallowest);
}
// Модули, в которые вынесены функции/константы из index.html. Если нужного
// объявления нет в переданном источнике (в разметке), ищем здесь — иначе нарезка
// после выноса не находила бы функцию и падала бы с «found 0». Имена глобальные
// и уникальные, поэтому безусловный фолбэк не может перепутать источники.
// ⚡ v13.281 (п.5б): список строится динамически — каждый файл js/*.js
//    (сортировка по имени для детерминизма) является кандидатом, поэтому
//    вынос новых групп функций из index.html не требует правки этого файла.
const EXTRACTED_SOURCES = (() => {
    const dir = path.join(ROOT, 'js');
    let files = [];
    try {
        files = fs.readdirSync(dir).filter(f => f.endsWith('.js')).sort();
    } catch (e) { files = []; }
    return files.map(f => {
        try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch (e) { return null; }
    }).filter(Boolean);
})();

function findExtracted(name, type, filter) {
    for (const src of EXTRACTED_SOURCES) {
        const found = candidates(src, name, type).filter(filter || (() => true));
        if (found.length) return { src, found };
    }
    return null;
}

function sliceFunction(source, name, opts) {
    let found = candidates(source, name, 'FunctionDeclaration');
    let src = source;
    if (found.length === 0 && (!opts || opts.fallback !== false)) {
        const alt = findExtracted(name, 'FunctionDeclaration');
        if (alt) { found = alt.found; src = alt.src; }
    }
    if (found.length !== 1) throw new Error(`Expected one function ${name}, found ${found.length}`);
    return src.slice(found[0].start, found[0].end);
}
function sliceConst(source, name, opts) {
    const isConst = d => d.node.kind === 'const';
    let found = candidates(source, name, 'VariableDeclaration').filter(isConst);
    let src = source;
    if (found.length === 0 && (!opts || opts.fallback !== false)) {
        const alt = findExtracted(name, 'VariableDeclaration', isConst);
        if (alt) { found = alt.found; src = alt.src; }
    }
    if (found.length !== 1) throw new Error(`Expected one const ${name}, found ${found.length}`);
    return src.slice(found[0].start, found[0].end);
}
// Combined source: markup + every extracted module. Guards that verify "this
// pattern exists somewhere in the game's code" should test SRC rather than HTML,
// so they keep passing as functions move out of index.html into js/*.js modules.
const SRC = [HTML, ...EXTRACTED_SOURCES].join('\n');
module.exports = {HTML, SRC, sliceFunction, sliceConst, ROOT, declarations};

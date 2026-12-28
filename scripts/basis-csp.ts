/**
 * Der Basis-Transcoder aus three.js baut zwei Hilfsfunktionen mit `new Function`. Die Content Security
 * Policy der App verbietet das zu Recht. Hier werden beide Stellen durch gleichwertigen, festen Code ersetzt
 * (so, wie ihn Emscripten mit -sDYNAMIC_EXECUTION=0 erzeugt). Passt die Vorlage nicht mehr, bricht der Build ab.
 */
import type { Plugin } from 'vite';

const EDITS: readonly (readonly [string, string])[] = [
  [
    'let[args,invokerFnBody]=createJsInvoker(argTypes,isClassMethodFunc,returns,isAsync);args.push(invokerFnBody);var invokerFn=newFunc(Function,args)(...closureArgs);',
    `var invokerFn=function(...args){
if(args.length!==argCount-2)throwBindingError("function "+humanName+" called with "+args.length+" arguments, expected "+(argCount-2));
var destructors=needsDestructorStack?[]:null;
var wired=[];
if(isClassMethodFunc)wired.push(argTypes[1]["toWireType"](destructors,this));
for(var i=0;i<argCount-2;++i)wired.push(argTypes[i+2]["toWireType"](destructors,args[i]));
var rv=cppInvokerFunc(cppTargetFunc,...wired);
if(needsDestructorStack)runDestructors(destructors);
else for(var i=isClassMethodFunc?1:2;i<argTypes.length;++i)if(argTypes[i].destructorFunction!==null)argTypes[i].destructorFunction(wired[isClassMethodFunc?i-1:i-2]);
if(returns)return argTypes[0]["fromWireType"](rv)};`,
  ],
  [
    'params.push(functionBody);var invokerFunction=newFunc(Function,params)(...args);',
    `var invokerFunction=function(obj,func,destructorsRef,ptr){
var at=0;var list=[];
for(var i=0;i<argCount;++i){list.push(types[i].readValueFromPointer(ptr+at));at+=types[i]["argPackAdvance"]}
var rv=kind===1?new func(...list):kind===0?func.call(obj,...list):func.call(...list);
if(!retType.isVoid)return emval_returnValue(retType,destructorsRef,rv)};`,
  ],
];

export function patchBasis(source: string): string {
  let out = source;
  for (const [from, to] of EDITS) {
    if (out.split(from).length !== 2) throw new Error('Basis-Transcoder: erwartete Stelle nicht gefunden. scripts/basis-csp.ts an die neue three.js-Version anpassen.');
    out = out.replace(from, () => to);
  }
  if (/newFunc\(Function|new Function|\beval\(/.test(out)) throw new Error('Basis-Transcoder enthält weiterhin dynamischen Code.');
  return out;
}

export function basisCsp(): Plugin {
  return {
    name: 'sakura-vinyl:basis-csp',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = Object.values(bundle).filter((f) => f.type === 'asset' && /basis_transcoder.*\.js$/.test(f.fileName));
      if (files.length !== 1) throw new Error(`Basis-Transcoder: ${files.length} Dateien statt einer im Build.`);
      for (const f of files) if (f.type === 'asset') f.source = patchBasis(typeof f.source === 'string' ? f.source : new TextDecoder().decode(f.source));
    },
  };
}

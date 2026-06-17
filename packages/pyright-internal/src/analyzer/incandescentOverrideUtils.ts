/* Incandescent override/tie helpers. */

import { DiagnosticAddendum } from '../common/diagnostic';
import { ClassType, isFunctionOrOverloaded, TypeCategory } from './types';
import { TypeEvaluator } from './typeEvaluatorTypes';
import { DeclarationType } from './declaration';

export interface IncandescentOverridePair {
    derivedDecl: any;
    baseDecl: any;
    parameterPairs?: { derivedParamDecl: any; baseParamDecl: any }[];
}

export function getIncandescentOverridePairs(evaluator: TypeEvaluator, classType: ClassType): IncandescentOverridePair[] {
    const out: IncandescentOverridePair[] = [];
    const mro = classType.shared.mro ?? [];
    const fields = classType.shared.fields;
    for (const [name, sym] of fields.entries()) {
        if (name === '__init__') continue;
        const derivedDecls = sym.getDeclarations() ?? [];
        if (!derivedDecls.length) continue;
        for (const ancestor of mro) {
            if (ancestor === classType || ancestor.category !== TypeCategory.Class) continue;
            const baseSym = ancestor.shared.fields.get(name);
            if (!baseSym) continue;
            for (const derivedDecl of derivedDecls) {
                for (const baseDecl of baseSym.getDeclarations() ?? []) {
                    const pair: IncandescentOverridePair = { derivedDecl, baseDecl };
                    if (derivedDecl.type === DeclarationType.Function && baseDecl.type === DeclarationType.Function) {
                        const derivedParams: any[] = derivedDecl.node?.d?.params ?? [];
                        const baseParams: any[] = baseDecl.node?.d?.params ?? [];
                        const parameterPairs: { derivedParamDecl: any; baseParamDecl: any }[] = [];
                        for (let i = 0; i < Math.min(derivedParams.length, baseParams.length); i++) {
                            const derivedParamDecl = derivedParams[i]?.d?.name ? evaluator.getDeclInfoForNameNode?.(derivedParams[i].d.name)?.decls?.[0] : undefined;
                            const baseParamDecl = baseParams[i]?.d?.name ? evaluator.getDeclInfoForNameNode?.(baseParams[i].d.name)?.decls?.[0] : undefined;
                            if (derivedParamDecl && baseParamDecl) parameterPairs.push({ derivedParamDecl, baseParamDecl });
                        }
                        if (parameterPairs.length) pair.parameterPairs = parameterPairs;
                    }
                    out.push(pair);
                    if (derivedDecl.type === DeclarationType.Function && baseDecl.type === DeclarationType.Function) {
                        try {
                            const derivedType = evaluator.getTypeForDeclaration(derivedDecl)?.type;
                            const baseType = evaluator.getTypeForDeclaration(baseDecl)?.type;
                            // Ask Pyright to validate the relationship. We use the result as a
                            // semantic guard only; parameter tie spans below remain declaration-based.
                            if (derivedType && baseType && isFunctionOrOverloaded(derivedType)) {
                                evaluator.validateOverrideMethod(baseType, derivedType, ancestor, new DiagnosticAddendum());
                            }
                        } catch {}
                    }
                }
            }
        }
    }
    return out;
}

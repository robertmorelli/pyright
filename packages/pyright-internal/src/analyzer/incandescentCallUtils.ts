/*
 * Incandescent call-resolution helpers.
 *
 * These wrap Pyright evaluator facts so the visualizer doesn't manually chase
 * constructors, overloads, bound methods, or callable instances downstream.
 */

import { CallNode } from '../parser/parseNodes';
import { TypeEvaluator } from './typeEvaluatorTypes';

export function getIncandescentCallTargetDeclarations(evaluator: TypeEvaluator, callNode: CallNode): any[] {
    try {
        // Ensure the call and its callee are evaluated before asking for signature info.
        evaluator.getTypeOfExpression(callNode);
        evaluator.getTypeOfExpression(callNode.d.leftExpr);
    } catch {}

    const out: any[] = [];
    const seen = new Set<any>();

    try {
        const sigInfo = evaluator.getCallSignatureInfo(callNode, 0, true);
        for (const sig of sigInfo?.signatures ?? []) {
            const decl = sig.type?.shared?.declaration;
            if (decl && !seen.has(decl)) {
                seen.add(decl);
                out.push(decl);
            }
        }
    } catch {}

    return out;
}

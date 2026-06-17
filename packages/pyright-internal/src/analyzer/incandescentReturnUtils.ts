/* Incandescent return/yield helpers. */

import { getChildNodes } from './parseTreeWalker';
import { FunctionNode, LambdaNode, ParseNode, ParseNodeType } from '../parser/parseNodes';
import { TypeEvaluator } from './typeEvaluatorTypes';

export interface IncandescentReturnInfo {
    expressions: ParseNode[];
    yields: ParseNode[];
    yieldFroms: ParseNode[];
    inferredReturnType?: any;
    isAsync?: boolean;
    isGenerator?: boolean;
    isAsyncGenerator?: boolean;
    hasImplicitNone?: boolean;
    isNoReturn?: boolean;
}

export function getIncandescentReturnInfo(evaluator: TypeEvaluator, funcNode: FunctionNode | LambdaNode): IncandescentReturnInfo {
    const expressions: ParseNode[] = [];
    const yields: ParseNode[] = [];
    const yieldFroms: ParseNode[] = [];
    const visit = (node: ParseNode) => {
        if (node.nodeType === ParseNodeType.Function && node !== funcNode) return;
        if (node.nodeType === ParseNodeType.Lambda && node !== funcNode) return;
        if (!(evaluator.isNodeReachable?.(node) ?? true)) return;

        if (node.nodeType === ParseNodeType.Return) {
            const expr = node.d.expr;
            if (expr) expressions.push(expr);
            return;
        }
        if (node.nodeType === ParseNodeType.Lambda && node === funcNode) {
            const expr = node.d.expr;
            if (expr) expressions.push(expr);
            return;
        }
        if (node.nodeType === ParseNodeType.Yield) {
            const expr = node.d.expr;
            if (expr) yields.push(expr);
            return;
        }
        if (node.nodeType === ParseNodeType.YieldFrom) {
            const expr = node.d.expr;
            if (expr) yieldFroms.push(expr);
            return;
        }

        for (const child of getChildNodes(node) as Array<ParseNode | undefined>) {
            if (child) visit(child);
        }
    };
    visit(funcNode);

    let inferredReturnType: any;
    try {
        if (funcNode.nodeType === ParseNodeType.Function) {
            const fn = evaluator.getTypeOfFunction?.(funcNode);
            if (fn?.functionType) inferredReturnType = evaluator.getInferredReturnType(fn.functionType as any);
        }
    } catch {}

    const isAsync = funcNode.nodeType === ParseNodeType.Function ? funcNode.d.isAsync : false;
    const isGenerator = yields.length > 0 || yieldFroms.length > 0;
    let hasImplicitNone = false;
    try {
        if (funcNode.nodeType === ParseNodeType.Function) {
            hasImplicitNone = evaluator.isAfterNodeReachable?.(funcNode.d.suite) ?? false;
        }
    } catch {}
    let isNoReturn = false;
    try {
        const declaredReturnType = funcNode.nodeType === ParseNodeType.Function ? evaluator.getDeclaredReturnType(funcNode) : undefined;
        const printed = declaredReturnType ? evaluator.printType(declaredReturnType) : (inferredReturnType ? evaluator.printType(inferredReturnType) : undefined);
        isNoReturn = printed === 'NoReturn' || printed === 'Never';
    } catch {}

    return {
        expressions,
        yields,
        yieldFroms,
        inferredReturnType,
        isAsync,
        isGenerator,
        isAsyncGenerator: isAsync && isGenerator,
        hasImplicitNone,
        isNoReturn,
    };
}

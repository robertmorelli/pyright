/* Incandescent implicit-call helpers. */

import { ParseNode, ParseNodeType } from '../parser/parseNodes';
import { OperatorType } from '../parser/tokenizerTypes';
import { TypeEvaluator } from './typeEvaluatorTypes';

const binary = new Map<OperatorType, string>([
    [OperatorType.Add, '__add__'], [OperatorType.Subtract, '__sub__'], [OperatorType.Multiply, '__mul__'],
    [OperatorType.Divide, '__truediv__'], [OperatorType.FloorDivide, '__floordiv__'], [OperatorType.Mod, '__mod__'],
    [OperatorType.Power, '__pow__'], [OperatorType.MatrixMultiply, '__matmul__'], [OperatorType.BitwiseAnd, '__and__'],
    [OperatorType.BitwiseOr, '__or__'], [OperatorType.BitwiseXor, '__xor__'], [OperatorType.LeftShift, '__lshift__'],
    [OperatorType.RightShift, '__rshift__'], [OperatorType.LessThan, '__lt__'], [OperatorType.LessThanOrEqual, '__le__'],
    [OperatorType.GreaterThan, '__gt__'], [OperatorType.GreaterThanOrEqual, '__ge__'], [OperatorType.Equals, '__eq__'],
    [OperatorType.NotEquals, '__ne__'],
]);
const unary = new Map<OperatorType, string>([
    [OperatorType.Add, '__pos__'], [OperatorType.Subtract, '__neg__'], [OperatorType.BitwiseInvert, '__invert__'],
]);
const augmented = new Map<OperatorType, string>([
    [OperatorType.AddEqual, '__iadd__'], [OperatorType.SubtractEqual, '__isub__'], [OperatorType.MultiplyEqual, '__imul__'],
    [OperatorType.DivideEqual, '__itruediv__'], [OperatorType.FloorDivideEqual, '__ifloordiv__'], [OperatorType.ModEqual, '__imod__'],
    [OperatorType.PowerEqual, '__ipow__'], [OperatorType.MatrixMultiplyEqual, '__imatmul__'], [OperatorType.BitwiseAndEqual, '__iand__'],
    [OperatorType.BitwiseOrEqual, '__ior__'], [OperatorType.BitwiseXorEqual, '__ixor__'], [OperatorType.LeftShiftEqual, '__ilshift__'],
    [OperatorType.RightShiftEqual, '__irshift__'],
]);

const builtinProtocols = new Map<string, string>([
    ['len', '__len__'], ['iter', '__iter__'], ['next', '__next__'], ['repr', '__repr__'], ['str', '__str__'],
    ['hash', '__hash__'], ['bool', '__bool__'], ['abs', '__abs__'], ['int', '__int__'], ['float', '__float__'],
    ['reversed', '__reversed__'],
]);

export interface IncandescentImplicitCallArg {
    argExpr: ParseNode;
    paramDecl?: any;
}

export interface IncandescentImplicitCall {
    method: string;
    self: ParseNode;
    args: ParseNode[];
    argMap?: IncandescentImplicitCallArg[];
    callRange: ParseNode;
    declaration?: any;
    resultType?: any;
}

function attachDeclarations(evaluator: TypeEvaluator, calls: IncandescentImplicitCall[]) {
    for (const call of calls) {
        try {
            const t = evaluator.getTypeOfExpression(call.self as any)?.type;
            const bound = t ? evaluator.getBoundMagicMethod(t as any, call.method) : undefined;
            call.declaration = (bound as any)?.shared?.declaration;
            call.resultType = evaluator.getTypeOfMagicMethodCall?.(t as any, call.method, call.args.map(arg => evaluator.getTypeOfExpression(arg as any)), call.callRange as any, undefined)?.type;
            const rawParams: any[] = call.declaration?.node?.d?.params ?? [];
            const params = rawParams.length ? rawParams.slice(1) : rawParams;
            call.argMap = call.args.map((argExpr, i) => {
                const nameNode = params[i]?.d?.name;
                const paramDecl = nameNode ? evaluator.getDeclInfoForNameNode?.(nameNode)?.decls?.[0] : undefined;
                return { argExpr, paramDecl };
            });
        } catch {}
    }
}

export function getIncandescentBuiltinProtocolCalls(evaluator: TypeEvaluator, node: ParseNode): IncandescentImplicitCall[] {
    const d: any = node.d;
    if (node.nodeType !== ParseNodeType.Call || !d?.leftExpr || d.leftExpr.nodeType !== ParseNodeType.Name) return [];
    const method = builtinProtocols.get(d.leftExpr.d.value);
    const firstArg = d.args?.[0]?.d?.valueExpr;
    if (!method || !firstArg) return [];
    const calls = [{ method, self: firstArg, args: [], callRange: node }];
    attachDeclarations(evaluator, calls);
    return calls;
}

export function getIncandescentImplicitCalls(evaluator: TypeEvaluator, node: ParseNode): IncandescentImplicitCall[] {
    const d: any = node.d;
    if (!d) return [];
    let calls: IncandescentImplicitCall[] = [];
    if (node.nodeType === ParseNodeType.BinaryOperation) {
        const method = binary.get(d.operator);
        if (method) calls.push({ method, self: d.leftExpr, args: [d.rightExpr].filter(Boolean), callRange: node });
    } else if (node.nodeType === ParseNodeType.UnaryOperation) {
        const method = unary.get(d.operator);
        if (method) calls.push({ method, self: d.expr, args: [], callRange: node });
    } else if (node.nodeType === ParseNodeType.AugmentedAssignment) {
        const method = augmented.get(d.operator);
        if (method) calls.push({ method, self: d.leftExpr, args: [d.rightExpr].filter(Boolean), callRange: node });
    } else if (node.nodeType === ParseNodeType.Index) {
        const parent: any = node.parent;
        const isSet = parent?.nodeType === ParseNodeType.Assignment && parent.d.leftExpr === node;
        const args = (d.items ?? []).map((it: any) => it?.d?.valueExpr ?? it).filter(Boolean);
        if (isSet && parent.d.rightExpr) args.push(parent.d.rightExpr);
        calls.push({ method: isSet ? '__setitem__' : '__getitem__', self: d.leftExpr, args, callRange: node });
    } else if (node.nodeType === ParseNodeType.For) {
        if (d.iterableExpr) calls.push({ method: '__iter__', self: d.iterableExpr, args: [], callRange: node });
    } else if (node.nodeType === ParseNodeType.Await) {
        if (d.expr) calls.push({ method: '__await__', self: d.expr, args: [], callRange: node });
    } else if (node.nodeType === ParseNodeType.With) {
        for (const wi of d.withItems ?? []) {
            const cm = wi?.d?.expr;
            if (!cm) continue;
            calls.push({ method: '__enter__', self: cm, args: [], callRange: wi });
            calls.push({ method: '__exit__', self: cm, args: [], callRange: wi });
        }
    }

    attachDeclarations(evaluator, calls);
    return calls;
}

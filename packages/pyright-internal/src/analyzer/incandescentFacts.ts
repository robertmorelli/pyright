/* Central Incandescent fact API. */

import { ParseNode, ParseNodeType } from '../parser/parseNodes';
import { TypeEvaluator } from './typeEvaluatorTypes';
import { getChildNodes } from './parseTreeWalker';
import { getScopeForNode } from './scopeUtils';
import { isFunctionDeclaration, isParamDeclaration, isVariableDeclaration } from './declaration';
import { getIncandescentCallTargetDeclarations } from './incandescentCallUtils';
import { getIncandescentBuiltinProtocolCalls, getIncandescentImplicitCalls, IncandescentImplicitCall } from './incandescentDunderUtils';
import { getIncandescentOverridePairs, IncandescentOverridePair } from './incandescentOverrideUtils';
import { getIncandescentUsageInfo, IncandescentUsageInfo } from './incandescentUsageUtils';
import { getIncandescentReturnInfo, IncandescentReturnInfo } from './incandescentReturnUtils';

export interface IncandescentCallInfo {
    declarations: any[];
    argMap: { paramName?: string; argExpr: ParseNode; paramCategory?: number; mapsToVarArgList?: boolean; paramDecl?: any }[];
    returnType?: any;
    calleeType?: any;
}

export interface IncandescentAnnotationOwner {
    annotation: ParseNode;
    ownerDecl: any;
}

export interface IncandescentDefinitionFact {
    decl: any;
    name: string;
    start?: number;
    end?: number;
    range?: any;
    type?: any;
}

export interface IncandescentFacts {
    getUsageInfo(node: ParseNode): IncandescentUsageInfo;
    getDefinitionForNode(node: ParseNode): IncandescentDefinitionFact | undefined;
    getCallInfo(callNode: ParseNode): IncandescentCallInfo;
    getImplicitCalls(node: ParseNode): IncandescentImplicitCall[];
    getBuiltinProtocolCalls(node: ParseNode): IncandescentImplicitCall[];
    getOverridePairs(classType: any): IncandescentOverridePair[];
    getReturnInfo(funcNode: ParseNode): IncandescentReturnInfo;
    getAnnotationOwners(root: ParseNode): IncandescentAnnotationOwner[];
    getDeclarationRole(decl: any): string | undefined;
    isReachable(node: ParseNode): boolean;
    warm(root: ParseNode): void;
    stats(): { usages: number; calls: number; implicit: number; builtin: number; returns: number; annotations: number; reachable: number };
}

const factsByEvaluator = new WeakMap<TypeEvaluator, IncandescentFacts>();

export function getIncandescentFacts(evaluator: TypeEvaluator): IncandescentFacts {
    const cached = factsByEvaluator.get(evaluator);
    if (cached) return cached;

    const definitionCache = new WeakMap<ParseNode, IncandescentDefinitionFact | undefined>();
    const usageCache = new WeakMap<ParseNode, IncandescentUsageInfo>();
    const callCache = new WeakMap<ParseNode, IncandescentCallInfo>();
    const implicitCache = new WeakMap<ParseNode, IncandescentImplicitCall[]>();
    const builtinCache = new WeakMap<ParseNode, IncandescentImplicitCall[]>();
    const overrideCache = new WeakMap<object, IncandescentOverridePair[]>();
    const reachableCache = new WeakMap<ParseNode, boolean>();
    const returnCache = new WeakMap<ParseNode, IncandescentReturnInfo>();
    const annotationOwnersCache = new WeakMap<ParseNode, IncandescentAnnotationOwner[]>();
    const roleCache = new WeakMap<object, string | undefined>();
    const stat = { usages: 0, calls: 0, implicit: 0, builtin: 0, returns: 0, annotations: 0, reachable: 0 };

    const facts: IncandescentFacts = {
        getDefinitionForNode: (node) => {
            if (definitionCache.has(node)) return definitionCache.get(node);
            const nameNode: any = (node as any).d?.member ?? node;
            let decl: any;
            try { decl = evaluator.getDeclInfoForNameNode?.(nameNode as any)?.decls?.[0]; } catch {}
            if (!decl?.range) decl = facts.getUsageInfo(node).declarations?.[0];
            if (!decl?.range && !decl?.incandescentSynthetic) {
                definitionCache.set(node, undefined);
                return undefined;
            }
            let typ: any;
            try { typ = evaluator.getTypeOfExpression(node as any)?.type; } catch {}
            const fact = {
                decl,
                name: (nameNode as any).d?.value ?? '',
                start: decl.incandescentSynthetic ? nameNode.start : undefined,
                end: decl.incandescentSynthetic ? nameNode.start + nameNode.length : undefined,
                range: decl.incandescentSynthetic ? undefined : decl.range,
                type: typ,
            };
            definitionCache.set(node, fact);
            return fact;
        },
        getUsageInfo: (node) => {
            const cached = usageCache.get(node);
            if (cached) return cached;
            const info: any = getIncandescentUsageInfo(node);
            try {
                const nameNode: any = (node as any).d?.member ?? node;
                const declInfo = evaluator.getDeclInfoForNameNode?.(nameNode as any);
                info.declarations = declInfo?.decls?.length ? declInfo.decls : (info.syntheticDeclaration ? [info.syntheticDeclaration] : []);
            } catch {}
            usageCache.set(node, info);
            stat.usages++;
            return info;
        },
        getCallInfo: (callNode) => {
            const cached = callCache.get(callNode);
            if (cached) return cached;
            let returnType: any;
            let calleeType: any;
            try { returnType = evaluator.getTypeOfExpression(callNode as any)?.type; } catch {}
            try { calleeType = evaluator.getTypeOfExpression((callNode as any).d?.leftExpr)?.type; } catch {}
            const declarations = getIncandescentCallTargetDeclarations(evaluator, callNode as any);
            const argMap = evaluator.getCallArgsMapping?.(callNode as any) ?? [];
            const primaryDecl: any = declarations[0];
            const rawParams: any[] = primaryDecl?.node?.d?.params ?? [];
            const starParam = rawParams.find(p => p?.d?.category === 1);
            const kwargsParam = rawParams.find(p => p?.d?.category === 2);
            const paramDeclFor = (m: any) => {
                let paramNode = m.paramName ? rawParams.find(p => p?.d?.name?.d?.value === m.paramName) : undefined;
                if (!paramNode && m.paramCategory === 2) paramNode = kwargsParam;
                if (!paramNode && m.mapsToVarArgList) paramNode = starParam;
                const nameNode = paramNode?.d?.name;
                return nameNode ? evaluator.getDeclInfoForNameNode?.(nameNode)?.decls?.[0] : undefined;
            };
            const info = {
                declarations,
                argMap: argMap.map((m: any) => ({ ...m, paramDecl: paramDeclFor(m) })),
                returnType,
                calleeType,
            };
            callCache.set(callNode, info);
            stat.calls++;
            return info;
        },
        getImplicitCalls: (node) => {
            const cached = implicitCache.get(node);
            if (cached) return cached;
            const calls = getIncandescentImplicitCalls(evaluator, node);
            implicitCache.set(node, calls);
            stat.implicit++;
            return calls;
        },
        getBuiltinProtocolCalls: (node) => {
            const cached = builtinCache.get(node);
            if (cached) return cached;
            const calls = getIncandescentBuiltinProtocolCalls(evaluator, node);
            builtinCache.set(node, calls);
            stat.builtin++;
            return calls;
        },
        getOverridePairs: (classType) => {
            const cached = overrideCache.get(classType);
            if (cached) return cached;
            const pairs = getIncandescentOverridePairs(evaluator, classType);
            overrideCache.set(classType, pairs);
            return pairs;
        },
        getReturnInfo: (funcNode) => {
            const cached = returnCache.get(funcNode);
            if (cached) return cached;
            const info = getIncandescentReturnInfo(evaluator, funcNode as any);
            returnCache.set(funcNode, info);
            stat.returns++;
            return info;
        },
        getAnnotationOwners: (root) => {
            const cached = annotationOwnersCache.get(root);
            if (cached) return cached;
            const out: IncandescentAnnotationOwner[] = [];
            const ownerDecl = (nameNode: any) => nameNode ? evaluator.getDeclInfoForNameNode?.(nameNode)?.decls?.[0] : undefined;
            const visit = (node: ParseNode) => {
                const d: any = (node as any).d;
                let annotation: ParseNode | undefined;
                let ownerNameNode: any;
                if (node.nodeType === ParseNodeType.Function) {
                    annotation = d?.returnAnnotation;
                    ownerNameNode = d?.name;
                } else if (node.nodeType === ParseNodeType.Parameter) {
                    annotation = d?.annotation;
                    ownerNameNode = d?.name;
                } else if (node.nodeType === ParseNodeType.TypeAnnotation) {
                    annotation = d?.annotation;
                    const valueExpr = d?.valueExpr;
                    ownerNameNode = valueExpr?.nodeType === ParseNodeType.MemberAccess ? valueExpr.d?.member : valueExpr;
                }
                const decl = annotation && ownerDecl(ownerNameNode);
                if (annotation && decl) out.push({ annotation, ownerDecl: decl });
                for (const child of getChildNodes(node) as Array<ParseNode | undefined>) {
                    if (child) visit(child);
                }
            };
            visit(root);
            annotationOwnersCache.set(root, out);
            stat.annotations++;
            return out;
        },
        getDeclarationRole: (decl) => {
            if (!decl || !decl.node) return undefined;
            if (roleCache.has(decl)) return roleCache.get(decl);
            let role: string | undefined;
            const enclosingKind = (node: ParseNode, ...kinds: ParseNodeType[]) => {
                let cur: ParseNode | undefined = node;
                while ((cur = cur.parent)) {
                    if (kinds.includes(cur.nodeType)) return cur;
                }
                return undefined;
            };
            if (isParamDeclaration(decl)) {
                const fn = enclosingKind(decl.node, ParseNodeType.Function, ParseNodeType.Lambda);
                role = fn && enclosingKind(fn, ParseNodeType.Class) ? 'method_param' : 'function_param';
            } else if (isFunctionDeclaration(decl)) {
                role = enclosingKind(decl.node, ParseNodeType.Class) ? 'method_return' : 'function_return';
            } else if (isVariableDeclaration(decl)) {
                if (decl.isDefinedByMemberAccess) role = 'member';
                else {
                    const scope = getScopeForNode(decl.node);
                    if (scope?.type === 4) role = 'global';
                    else if (scope?.type === 3) role = 'member';
                    else if (scope?.type === 2) role = 'local';
                }
            }
            roleCache.set(decl, role);
            return role;
        },
        isReachable: (node) => {
            const cached = reachableCache.get(node);
            if (cached !== undefined) return cached;
            const reachable = evaluator.isNodeReachable?.(node) ?? true;
            reachableCache.set(node, reachable);
            stat.reachable++;
            return reachable;
        },
        warm: (root) => {
            const visit = (node: ParseNode) => {
                facts.getUsageInfo(node);
                facts.isReachable(node);
                if (node.nodeType === ParseNodeType.Call) {
                    facts.getCallInfo(node);
                    facts.getBuiltinProtocolCalls(node);
                } else {
                    facts.getImplicitCalls(node);
                }
                if (node.nodeType === ParseNodeType.Function || node.nodeType === ParseNodeType.Lambda) {
                    facts.getReturnInfo(node);
                }
                for (const child of getChildNodes(node) as Array<ParseNode | undefined>) {
                    if (child) visit(child);
                }
            };
            visit(root);
            facts.getAnnotationOwners(root);
        },
        stats: () => ({ ...stat }),
    };

    factsByEvaluator.set(evaluator, facts);
    return facts;
}

/*
 * Incandescent integration helpers.
 *
 * These helpers intentionally live in the Pyright fork so source-use semantics
 * are owned next to Pyright's parser/binder data rather than duplicated in the
 * downstream visualizer.
 */

import { ParseNode, ParseNodeType } from '../parser/parseNodes';

export type IncandescentUsageKind = 'read' | 'write' | 'call';

export interface IncandescentUsageInfo {
    kind: IncandescentUsageKind;
    valueNode?: ParseNode | undefined;
    syntheticDeclaration?: any;
    declarations?: any[];
}

function isScopeBoundary(node: ParseNode): boolean {
    return node.nodeType === ParseNodeType.Suite ||
        node.nodeType === ParseNodeType.Module ||
        node.nodeType === ParseNodeType.Function ||
        node.nodeType === ParseNodeType.Class ||
        node.nodeType === ParseNodeType.Lambda;
}

function targetContains(target: ParseNode | undefined, needle: ParseNode): boolean {
    if (!target) return false;
    if (target === needle) return true;
    if ((target.nodeType === ParseNodeType.Tuple || target.nodeType === ParseNodeType.List) && target.d.items) {
        return target.d.items.some((item) => targetContains(item, needle));
    }
    if (target.nodeType === ParseNodeType.TypeAnnotation) return targetContains(target.d.valueExpr, needle);
    if (target.nodeType === ParseNodeType.Unpack) return targetContains(target.d.expr, needle);
    if (target.nodeType === ParseNodeType.MemberAccess) return target.d.member === needle;
    return false;
}

function isCallTarget(node: ParseNode): boolean {
    if (node.nodeType === ParseNodeType.Call) return true;
    let cur: ParseNode | undefined = node;
    while (cur) {
        const parent: ParseNode | undefined = cur.parent;
        if (!parent) return false;
        if (parent.nodeType === ParseNodeType.Call && parent.d.leftExpr === cur) return true;
        if (parent.nodeType === ParseNodeType.MemberAccess && parent.d.member === cur) {
            cur = parent;
            continue;
        }
        return false;
    }
    return false;
}

function enclosingMatchSubject(node: ParseNode): ParseNode | undefined {
    let cur: ParseNode | undefined = node;
    while (cur) {
        const parent: ParseNode | undefined = cur.parent;
        if (!parent) return undefined;
        if (parent.nodeType === ParseNodeType.Match) return parent.d.expr;
        cur = parent;
    }
    return undefined;
}

function spanNode(startNode: ParseNode, endNode: ParseNode): ParseNode {
    return {
        nodeType: startNode.nodeType,
        start: startNode.start,
        length: endNode.start + endNode.length - startNode.start,
        parent: startNode.parent,
        d: (startNode as any).d,
    } as ParseNode;
}

function valueForTarget(target: ParseNode | undefined, value: ParseNode | undefined, needle: ParseNode): ParseNode | undefined {
    if (!target || !value) return value;
    if (target === needle) return value;
    if (target.nodeType === ParseNodeType.TypeAnnotation) return valueForTarget(target.d.valueExpr, value, needle);
    if (target.nodeType === ParseNodeType.Unpack) return value;
    if ((target.nodeType === ParseNodeType.Tuple || target.nodeType === ParseNodeType.List) && target.d.items) {
        const valueItems = (value.nodeType === ParseNodeType.Tuple || value.nodeType === ParseNodeType.List) ? value.d.items : undefined;
        const starIndex = target.d.items.findIndex((item) => item.nodeType === ParseNodeType.Unpack);
        for (let i = 0; i < target.d.items.length; i++) {
            const item = target.d.items[i];
            if (!targetContains(item, needle)) continue;
            if (!valueItems) return value;
            if (starIndex >= 0) {
                if (i < starIndex) return valueItems[i] ?? value;
                const suffixCount = target.d.items.length - starIndex - 1;
                if (i > starIndex) {
                    const valueIndex = valueItems.length - suffixCount + (i - starIndex - 1);
                    return valueItems[valueIndex] ?? value;
                }
                const start = valueItems[starIndex];
                const end = valueItems[valueItems.length - suffixCount - 1];
                return start && end && end.start >= start.start ? spanNode(start, end) : value;
            }
            return valueItems[i] ?? value;
        }
    }
    return value;
}

// Classifies a resolved name/member node as a read or a write and, for writes,
// reports the value expression that produced the assignment when such a single
// expression exists. Member bases are reads: in `a.b = rhs`, `a` is read and
// only `b` is written.
export function getIncandescentUsageInfo(useNode: ParseNode): IncandescentUsageInfo {
    if (isCallTarget(useNode)) return { kind: 'call' };
    let cur: ParseNode | undefined = useNode;
    while (cur) {
        const parent: ParseNode | undefined = cur.parent;
        if (!parent) return { kind: 'read' };

        if (parent.nodeType === ParseNodeType.MemberAccess && parent.d.leftExpr === cur) {
            return { kind: 'read' };
        }

        if (parent.nodeType === ParseNodeType.Assignment && targetContains(parent.d.leftExpr, useNode)) {
            return { kind: 'write', valueNode: valueForTarget(parent.d.leftExpr, parent.d.rightExpr, useNode) };
        }

        if (parent.nodeType === ParseNodeType.AugmentedAssignment &&
            (parent.d.leftExpr === cur || parent.d.destExpr === cur)) {
            return { kind: 'write', valueNode: parent.d.rightExpr };
        }

        if (parent.nodeType === ParseNodeType.AssignmentExpression && parent.d.name === cur) {
            return { kind: 'write', valueNode: parent.d.rightExpr };
        }

        if (parent.nodeType === ParseNodeType.For && targetContains(parent.d.targetExpr, useNode)) {
            return { kind: 'write', valueNode: parent.d.iterableExpr };
        }

        if (parent.nodeType === ParseNodeType.WithItem && targetContains(parent.d.target, useNode)) {
            return { kind: 'write', valueNode: parent.d.expr };
        }

        if (parent.nodeType === ParseNodeType.Except && parent.d.name === cur) return { kind: 'write' };

        if (parent.nodeType === ParseNodeType.Unpack && parent.d.expr === cur) {
            const gp = parent.parent;
            if (gp?.nodeType === ParseNodeType.Assignment && targetContains(gp.d.leftExpr, useNode)) {
                return { kind: 'write', valueNode: valueForTarget(gp.d.leftExpr, gp.d.rightExpr, useNode) };
            }
        }

        if (parent.nodeType === ParseNodeType.ImportAs && parent.d.alias === cur) return { kind: 'write' };
        if (parent.nodeType === ParseNodeType.ModuleName && parent.parent?.nodeType === ParseNodeType.ImportAs && !parent.parent.d.alias) {
            if (parent.d.nameParts?.[0] === cur) {
                return {
                    kind: 'write',
                    syntheticDeclaration: {
                        incandescentSynthetic: 'bare-import',
                        node: cur,
                        range: { start: { line: 0, character: cur.start }, end: { line: 0, character: cur.start + cur.length } },
                    },
                };
            }
            return { kind: 'read' };
        }
        if (parent.nodeType === ParseNodeType.ImportFromAs && (parent.d.alias === cur || (!parent.d.alias && parent.d.name === cur))) return { kind: 'write' };

        if (parent.nodeType === ParseNodeType.PatternCapture && parent.d.target === cur) {
            return { kind: 'write', valueNode: enclosingMatchSubject(parent) };
        }
        if (parent.nodeType === ParseNodeType.PatternAs && parent.d.target === cur) {
            return { kind: 'write', valueNode: enclosingMatchSubject(parent) };
        }

        if (parent.nodeType === ParseNodeType.TypeAnnotation && parent.d.valueExpr === cur) {
            const gp = parent.parent;
            if (gp?.nodeType === ParseNodeType.Assignment && gp.d.leftExpr === parent) {
                return { kind: 'write', valueNode: gp.d.rightExpr };
            }
            return { kind: 'write' };
        }

        if (parent.nodeType === ParseNodeType.Del) return { kind: 'write' };
        if (parent.nodeType === ParseNodeType.Parameter && parent.d.name === cur) return { kind: 'write' };
        if (isScopeBoundary(parent)) return { kind: 'read' };

        cur = parent;
    }

    return { kind: 'read' };
}

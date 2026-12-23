import { useEffect, useRef } from 'react';
import type { AppStatus, ViewId } from '../../types';

export type Target = { id: string } | { create: true } | { status: AppStatus };
export type Navigate = (view: ViewId, target?: Target) => void;
export type TargetProps = { target?: Target };

// 每次导航产生独立对象，等待懒加载模块挂载后消费。后台数据更新不能重开已关闭的编辑框。
export function useTarget<T extends { id: string }>(target: Target | undefined, items: T[], open: (row: T) => void) {
  const last = useRef<Target>();
  useEffect(() => {
    if (!target || target === last.current || !('id' in target)) return;
    last.current = target;
    const hit = items.find(x => x.id === target.id);
    if (hit) open(hit);
  }, [target, items, open]);
}

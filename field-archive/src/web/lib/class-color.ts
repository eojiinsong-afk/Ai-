/** 17단계: 분류 색 — 서고 색인 등재 순서대로 파랑 → 빨강 → 초록 → 노랑, 미분류는 회색 */
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import { api } from './api';
import { folderTone } from './folders';

export function useClassTone(): (className: string | null | undefined) => string {
  const { data } = useQuery({ queryKey: ['catalog'], queryFn: api.catalog, staleTime: 10_000 });
  const order = data?.classes.map((c) => c.name);
  const key = order?.join('|') ?? '';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useCallback((name) => folderTone(name, order), [key]);
}

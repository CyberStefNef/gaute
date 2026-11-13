import { useEffect, type RefObject } from 'react';
import { registerTourTarget, type TourTargetId, type TourTargetNode } from '@/lib/app-tour';
import { useTabSelected } from './tab-activity';

/**
 * Let the app tour spotlight this control. Only the selected tab registers,
 * since web keeps unselected tabs laid out behind it.
 */
export function useTourTarget(id: TourTargetId, ref: RefObject<TourTargetNode | null>) {
  const selected = useTabSelected();
  useEffect(() => (selected ? registerTourTarget(id, ref) : undefined), [id, ref, selected]);
}

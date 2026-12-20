import type { FoodStop } from './cart'

export interface Eat extends Omit<FoodStop, 'afterId'> {
  description: string
}

/**
 * Food stops the day builder can add between tours. None yet in Nassau: each
 * has to be a real, operating place, checked against its current listing,
 * before a guest is sent to it.
 */
export const EATS: Eat[] = []

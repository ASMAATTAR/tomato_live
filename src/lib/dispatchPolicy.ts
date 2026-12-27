import { distanceKm, locationCell } from "./geo";

const SURGE_CELL_RADIUS = 1;
export const BATCH_PICKUP_RADIUS_KM = 0.5;
export const BATCH_DELIVERY_RADIUS_KM = 1;

type RouteOrder = {
  restaurantId: string;
  pickupLocation: { lat: number; lng: number };
  deliveryLocation: { lat: number; lng: number };
};

export function selectDispatchRiderCandidates<T extends { _id: string }>(
  nearbyLocations: T[],
  alreadyOfferedRiderIds: Set<string>,
): T[] {
  const untried = nearbyLocations.filter(location => !alreadyOfferedRiderIds.has(location._id));
  return untried.length ? untried : nearbyLocations;
}

export function canBatchOrders(first: RouteOrder, second: RouteOrder): boolean {
  return first.restaurantId === second.restaurantId &&
    distanceKm(first.pickupLocation, second.pickupLocation) <= BATCH_PICKUP_RADIUS_KM &&
    distanceKm(first.deliveryLocation, second.deliveryLocation) <= BATCH_DELIVERY_RADIUS_KM;
}

export function neighboringCells(cell: string): string[] {
  const [latCell, lngCell] = cell.split(":").map(Number);
  if (!Number.isInteger(latCell) || !Number.isInteger(lngCell)) {
    throw new Error(`Invalid location cell: ${cell}`);
  }
  const cells: string[] = [];
  for (let latOffset = -SURGE_CELL_RADIUS; latOffset <= SURGE_CELL_RADIUS; latOffset++) {
    for (let lngOffset = -SURGE_CELL_RADIUS; lngOffset <= SURGE_CELL_RADIUS; lngOffset++) {
      cells.push(`${latCell + latOffset}:${lngCell + lngOffset}`);
    }
  }
  return cells;
}

export function surgePressure(
  cell: string,
  readyOrdersByCell: Map<string, number>,
  availableRidersByCell: Map<string, number>,
): number {
  const cells = neighboringCells(cell);
  const readyOrders = cells.reduce((sum, nearbyCell) => sum + (readyOrdersByCell.get(nearbyCell) || 0), 0);
  const availableRiders = cells.reduce((sum, nearbyCell) => sum + (availableRidersByCell.get(nearbyCell) || 0), 0);
  return readyOrders / Math.max(availableRiders, 1);
}

export function chooseSurgeCandidate<T extends {
  pickupCell?: string;
  pickupLocation: { lat: number; lng: number };
  createdAt: Date;
}>(
  candidates: T[],
  readyOrdersByCell: Map<string, number>,
  availableRidersByCell: Map<string, number>,
): T | undefined {
  return [...candidates].sort((first, second) => {
    const firstPressure = surgePressure(first.pickupCell || locationCell(first.pickupLocation), readyOrdersByCell, availableRidersByCell);
    const secondPressure = surgePressure(second.pickupCell || locationCell(second.pickupLocation), readyOrdersByCell, availableRidersByCell);
    return secondPressure - firstPressure || first.createdAt.getTime() - second.createdAt.getTime();
  })[0];
}

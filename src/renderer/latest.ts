export interface LatestGuard {
  next(): () => boolean;
  invalidate(): void;
}

export function createLatestGuard(): LatestGuard {
  let version = 0;
  return {
    next() {
      const token = ++version;
      return () => token === version;
    },
    invalidate() {
      version++;
    },
  };
}

export function createAppSync<TTrip, TCategory, TTemplate, TDetail>() {
  const tripsGuard = createLatestGuard();
  const metadataGuard = createLatestGuard();
  const detailGuard = createLatestGuard();
  let activeTripId: number | null = null;

  function selectTrip(id: number | null) {
    if (activeTripId !== id) {
      activeTripId = id;
      detailGuard.invalidate();
    }
  }

  return {
    selectTrip,
    invalidateDetail() {
      detailGuard.invalidate();
    },
    async refresh(handlers: {
      listTrips(): Promise<TTrip[]>;
      listCategories(): Promise<TCategory[]>;
      listTripTemplates(): Promise<TTemplate[]>;
      setTrips(value: TTrip[]): void;
      setCategories(value: TCategory[]): void;
      setTemplates(value: TTemplate[]): void;
    }) {
      const isTripsCurrent = tripsGuard.next();
      const isMetaCurrent = metadataGuard.next();
      const tripsPromise = handlers.listTrips().then(recentTrips => {
        if (isTripsCurrent()) handlers.setTrips(recentTrips);
      });
      const metaPromise = Promise.all([handlers.listCategories(), handlers.listTripTemplates()]).then(
        ([availableCategories, availableTemplates]) => {
          if (!isMetaCurrent()) return;
          handlers.setCategories(availableCategories);
          handlers.setTemplates(availableTemplates);
        },
      );
      await Promise.all([tripsPromise, metaPromise]);
    },
    async loadTrip(id: number | null, handlers: {
      getTrip(tripId: number): Promise<TDetail>;
      setDetail(value: TDetail | null): void;
      setDetailError(value: unknown): void;
    }) {
      activeTripId = id;
      detailGuard.invalidate();
      handlers.setDetail(null);
      handlers.setDetailError(null);
      if (id === null) return;
      const isCurrent = detailGuard.next();
      try {
        const result = await handlers.getTrip(id);
        if (isCurrent() && activeTripId === id) handlers.setDetail(result);
      } catch (error) {
        if (isCurrent() && activeTripId === id) handlers.setDetailError(error);
      }
    },
    async reloadTrip(targetTripId: number, handlers: {
      getTrip(tripId: number): Promise<TDetail>;
      listTrips(): Promise<TTrip[]>;
      setDetail(value: TDetail): void;
      setTrips(value: TTrip[]): void;
    }) {
      const isTripsCurrent = tripsGuard.next();
      if (activeTripId !== targetTripId) {
        const list = await handlers.listTrips();
        if (isTripsCurrent()) handlers.setTrips(list);
        return;
      }
      const isDetailCurrent = detailGuard.next();
      const [result, list] = await Promise.all([handlers.getTrip(targetTripId), handlers.listTrips()]);
      if (isDetailCurrent() && activeTripId === targetTripId) handlers.setDetail(result);
      if (isTripsCurrent()) handlers.setTrips(list);
    },
  };
}

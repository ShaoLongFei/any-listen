export interface InitState {
  lists: Map<
    string,
    {
      requestPromise?: Promise<Koda.Resource.TagItem[]>
      cacheTime: number
    }
  >
}

export const sortsState: InitState = {
  lists: new Map(),
}

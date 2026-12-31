export interface InitState {
  lists: Map<
    string,
    {
      requestPromise?: Promise<Koda.Resource.TagItem[]>
      cacheTime: number
    }
  >
}

export const dateState: InitState = {
  lists: new Map(),
}

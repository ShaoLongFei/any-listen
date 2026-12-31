export interface InitState {
  lists: Map<
    string,
    {
      requestPromise?: Promise<Koda.IPCExtension.SonglistTagResult>
      cacheTime: number
    }
  >
}

export const tagsState: InitState = {
  lists: new Map(),
}

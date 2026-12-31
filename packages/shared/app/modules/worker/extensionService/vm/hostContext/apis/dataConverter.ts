const availableFromFormats: Koda.ExtensionVM.ConverterFormatFrom[] = ['base64', 'hex', 'utf-8']
const availableToFormats: Koda.ExtensionVM.ConverterFormatTo[] = ['binary', 'base64', 'hex', 'utf-8']
const availableBinaryToFormats: Koda.ExtensionVM.ConverterBinaryFormatTo[] = ['base64', 'hex', 'utf-8']

export const createDataConverter = (extension: Koda.Extension.Extension) => {
  return {
    dataConverterBinary: async <R extends Koda.ExtensionVM.ConverterBinaryFormatTo>(
      input: Uint8Array,
      toEncoding: R
    ): Promise<R extends 'binary' ? Uint8Array : string> => {
      if (!availableBinaryToFormats.includes(toEncoding)) {
        throw new Error(`Unsupported output format: ${toEncoding}`)
      }
      return Buffer.from(new Uint8Array(input)).toString(toEncoding) as R extends 'binary' ? Uint8Array : string
    },
    dataConverterString: async <R extends Koda.ExtensionVM.ConverterFormatTo>(
      input: string,
      fromEncoding: Koda.ExtensionVM.ConverterFormatFrom,
      toEncoding: R
    ): Promise<R extends 'binary' ? Uint8Array : string> => {
      if (!availableFromFormats.includes(fromEncoding)) {
        throw new Error(`Unsupported input format: ${fromEncoding}`)
      }
      if (!availableToFormats.includes(toEncoding)) {
        throw new Error(`Unsupported output format: ${toEncoding}`)
      }
      if (toEncoding === 'binary') {
        return new Uint8Array(Buffer.from(input, fromEncoding)) as R extends 'binary' ? Uint8Array : string
      }
      return Buffer.from(input, fromEncoding).toString(toEncoding) as R extends 'binary' ? Uint8Array : string
    },
  } as const
}

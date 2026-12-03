export declare const VENDORS: ReadonlyArray<{ id: string; name: string; test: RegExp }>
export declare function vendorOf(url: string): { id: string; name: string; test: RegExp } | null
export declare function classifyUrl(url: string): string | null

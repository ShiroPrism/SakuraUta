export interface SearchHit {
    songId: string;
    time: number;
    rawText?: string;
}
export interface SearchService {
    search(baseForm: string): Promise<SearchHit[]>;
    searchAny?(terms: string[]): Promise<SearchHit[]>;
}
export interface SqliteSearchServiceOptions {
    dbPath: string;
    limit?: number;
}
export declare class SqliteSearchService implements SearchService {
    private readonly dbPath;
    private readonly limit;
    constructor(options: SqliteSearchServiceOptions);
    search(baseForm: string): Promise<SearchHit[]>;
    searchAny(terms: string[]): Promise<SearchHit[]>;
}
export declare class StubSearchService implements SearchService {
    search(_baseForm: string): Promise<SearchHit[]>;
    searchAny(_terms: string[]): Promise<SearchHit[]>;
}
//# sourceMappingURL=index.d.ts.map
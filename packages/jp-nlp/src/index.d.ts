export interface Token {
    surface: string;
    base: string;
    pos: string;
    reading?: string;
}
export interface JpNlpAnalyzer {
    analyze(text: string): Promise<Token[]>;
    analyzeBatch?(texts: string[]): Promise<Token[][]>;
}
export declare function expandJapaneseVerbForms(term: string): string[];
export declare class SimpleJpNlpAnalyzer implements JpNlpAnalyzer {
    analyze(text: string): Promise<Token[]>;
    analyzeBatch(texts: string[]): Promise<Token[][]>;
}
export declare class MecabJpNlpAnalyzer implements JpNlpAnalyzer {
    analyze(text: string): Promise<Token[]>;
    analyzeBatch(texts: string[]): Promise<Token[][]>;
}
export declare class StubJpNlpAnalyzer extends SimpleJpNlpAnalyzer {
}
//# sourceMappingURL=index.d.ts.map
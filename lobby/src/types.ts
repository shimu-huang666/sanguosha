export interface ServerOptions {
	port?: number;
	replayDir?: string;
	replayLimit?: number;
}

export interface ServerInstance {
	start(): Promise<void>;
	stop(): Promise<void>;
}

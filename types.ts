export type Part = 
  | { text: string; }
  | { inlineData: { mimeType: string; data: string; }; };

export interface Message {
  role: 'user' | 'model';
  content: string;
  image?: string; // base64 data URL
}

export interface ChatSession {
  id: string;
  title: string;
  messages: Message[];
  lastModified: number;
}
import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { Message, Part, ChatSession } from './types';
import { startChat } from './services/geminiService';
import type { Chat, Content } from '@google/genai';
import { v4 as uuidv4 } from 'uuid';

import Sidebar from './components/Sidebar';
import Header from './components/Header';
import WelcomeScreen from './components/WelcomeScreen';
import ChatMessage from './components/ChatMessage';
import ChatInput from './components/ChatInput';
import Landing from './components/Landing';

const App: React.FC = () => {
    const [view, setView] = useState<'landing' | 'chat'>('landing');
    const [sessions, setSessions] = useState<ChatSession[]>([]);
    const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    const [isSidebarOpen, setSidebarOpen] = useState(window.innerWidth >= 768);
    const [isTransitioning, setIsTransitioning] = useState(false);

    const chatRef = useRef<Chat | null>(null);
    const messagesEndRef = useRef<HTMLDivElement>(null);

    // Load sessions from localStorage
    useEffect(() => {
        try {
            const savedSessions = localStorage.getItem('nexora-sessions');
            if (savedSessions) {
                const parsedSessions = JSON.parse(savedSessions);
                if (Array.isArray(parsedSessions) && parsedSessions.length > 0) {
                    setSessions(parsedSessions);
                    const savedActiveId = localStorage.getItem('nexora-active-session');
                    if (savedActiveId && parsedSessions.some(s => s.id === savedActiveId)) {
                        setActiveSessionId(savedActiveId);
                        setView('chat');
                    }
                }
            }
        } catch (error) {
            console.error("Failed to load sessions from localStorage", error);
        }
    }, []);

    // Save sessions to localStorage
    useEffect(() => {
        try {
            if (sessions.length > 0) {
                localStorage.setItem('nexora-sessions', JSON.stringify(sessions));
            }
            if (activeSessionId) {
                localStorage.setItem('nexora-active-session', activeSessionId);
            } else {
                 localStorage.removeItem('nexora-active-session');
            }
        } catch (error) {
            console.error("Failed to save sessions to localStorage", error);
        }
    }, [sessions, activeSessionId]);

    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [sessions, activeSessionId]);

    const changeView = (newView: 'landing' | 'chat') => {
        setIsTransitioning(true);
        setTimeout(() => {
            setView(newView);
            setIsTransitioning(false);
        }, 300); // Match animation duration
    };

    const handleSend = useCallback(async (text: string, imageBase64?: string) => {
        setIsLoading(true);
        let currentSessionId = activeSessionId;
        let isNewSession = false;

        const userParts: Part[] = [{ text }];
        if (imageBase64) {
            const mimeType = imageBase64.match(/data:(.*);base64,/)?.[1] || 'image/jpeg';
            const data = imageBase64.split(',')[1];
            userParts.unshift({ inlineData: { mimeType, data } });
        }
        
        const userMessage: Message = { role: 'user', content: text, image: imageBase64 };

        if (!currentSessionId) {
            isNewSession = true;
            const newId = uuidv4();
            currentSessionId = newId;
            const newSession: ChatSession = { id: newId, title: text.substring(0, 40), messages: [userMessage], lastModified: Date.now() };
            setSessions(prev => [newSession, ...prev]);
            setActiveSessionId(newId);
            if (view === 'landing') changeView('chat');
        } else {
            setSessions(prev => prev.map(s => s.id === currentSessionId ? { ...s, messages: [...s.messages, userMessage], lastModified: Date.now() } : s));
        }
        
        const getUpdatedSession = (currentSessions: ChatSession[]) => {
            if (isNewSession) {
                 return { id: currentSessionId, title: text.substring(0, 40), messages: [userMessage], lastModified: Date.now() };
            }
            return currentSessions.find(s => s.id === currentSessionId);
        };

        setSessions(prev => {
            const placeholderSession = getUpdatedSession(prev);
            if (placeholderSession) {
                const updatedMessages = [...placeholderSession.messages, { role: 'model' as const, content: '' }];
                 return prev.map(s => s.id === currentSessionId ? { ...s, messages: updatedMessages } : s);
            }
            return prev;
        });

        // Use a functional update to get the most recent state for history
        setSessions(prevSessions => {
            const activeSessionForHistory = getUpdatedSession(prevSessions);

            const history: Content[] = (activeSessionForHistory?.messages.slice(0, -1) || []).map(msg => ({
                role: msg.role,
                parts: msg.image
                    ? [{ inlineData: { mimeType: msg.image.match(/data:(.*);base64,/)?.[1] || 'image/jpeg', data: msg.image.split(',')[1] } }, { text: msg.content }]
                    : [{ text: msg.content }]
            }));
            
            const recentTopics = prevSessions
                .filter(s => s.id !== currentSessionId && s.messages.length > 0)
                .sort((a, b) => b.lastModified - a.lastModified)
                .slice(0, 5)
                .map(s => s.title);

            (async () => {
                try {
                    chatRef.current = startChat(history, recentTopics);
                    const stream = await chatRef.current.sendMessageStream({ message: userParts });

                    let fullResponse = '';
                    for await (const chunk of stream) {
                        fullResponse += chunk.text;
                        setSessions(current => current.map(s => {
                            if (s.id === currentSessionId) {
                                const updatedMessages = [...s.messages];
                                if (updatedMessages.length > 0 && updatedMessages[updatedMessages.length - 1].role === 'model') {
                                   updatedMessages[updatedMessages.length - 1].content = fullResponse;
                                }
                                return { ...s, messages: updatedMessages };
                            }
                            return s;
                        }));
                    }
                } catch (error) {
                    console.error("Error sending message:", error);
                     setSessions(current => current.map(s => {
                        if(s.id === currentSessionId){
                            const newMessages = [...s.messages];
                             if (newMessages.length > 0 && newMessages[newMessages.length - 1].role === 'model') {
                                newMessages[newMessages.length - 1].content = "عفواً، حصل خطأ. ممكن تجرب تاني؟";
                             }
                            return {...s, messages: newMessages};
                        }
                        return s;
                    }));
                } finally {
                    setIsLoading(false);
                }
            })();
            
            return prevSessions; 
        });

    }, [activeSessionId, view]);
    
    const createNewChat = () => {
        setActiveSessionId(null);
        changeView('landing');
    };

    const activeSession = sessions.find(s => s.id === activeSessionId);
    
    const animationStyle: React.CSSProperties = {
        transition: 'opacity 300ms ease-in-out',
        opacity: isTransitioning ? 0 : 1
    };

    return (
        <div style={{ position: 'relative', display: 'flex', width: '100%', height: '100%', fontSize: '0.875rem', color: 'var(--fg-primary)', backgroundColor: 'var(--bg-primary)'}}>
            <style>{`
                .custom-scrollbar::-webkit-scrollbar { width: 6px; }
                .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
                .custom-scrollbar::-webkit-scrollbar-thumb { background: #555; border-radius: 3px; }
            `}</style>
            
            <Sidebar 
                sessions={sessions}
                activeSessionId={activeSessionId}
                setActiveSessionId={(id) => {
                    setActiveSessionId(id);
                    if (view === 'landing') changeView('chat');
                }}
                createNewChat={createNewChat}
                isOpen={isSidebarOpen && view === 'chat'}
                setIsOpen={setSidebarOpen}
            />

            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden', transition: 'padding-left 0.3s ease-in-out', paddingLeft: isSidebarOpen && view === 'chat' && window.innerWidth >= 768 ? '18rem' : '0' }}>
                <div style={{ flexGrow: 1, display: 'flex', flexDirection: 'column', height: '100%', ...animationStyle }}>
                    {view === 'landing' ? (
                         <Landing onSend={handleSend} />
                    ) : (
                        <>
                            <Header setSidebarOpen={setSidebarOpen} isSidebarOpen={isSidebarOpen} />
                            <main style={{ flexGrow: 1, display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden', position: 'relative' }}>
                                <div className="custom-scrollbar" style={{ flexGrow: 1, overflowY: 'auto' }}>
                                    <div style={{ width: '100%', maxWidth: '48rem', margin: '0 auto', padding: '1rem 1rem 12rem 1rem' }}>
                                        {activeSession && activeSession.messages.length > 0 ? (
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem', paddingTop: '4rem' }}>
                                                {activeSession.messages.map((msg, index) => (
                                                    <ChatMessage
                                                        key={index}
                                                        message={msg}
                                                        isLoading={isLoading && index === activeSession.messages.length - 1 && msg.role === 'model'}
                                                    />
                                                ))}
                                            </div>
                                        ) : (
                                            <WelcomeScreen />
                                        )}
                                        <div ref={messagesEndRef} />
                                    </div>
                                </div>
                                <ChatInput onSend={handleSend} isLoading={isLoading} />
                            </main>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
};

export default App;
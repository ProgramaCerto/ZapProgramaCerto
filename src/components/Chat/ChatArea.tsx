import React, { useState, useEffect, useRef } from 'react';
import {
  ArrowLeft,
  Send,
  Camera,
  Image as ImageIcon,
  X,
  Trash2,
  MoreVertical,
  UserPlus,
  Check,
  User,
  Loader2,
  Download,
  Mail,
  Reply,
  Upload,
} from 'lucide-react';
import { Chat, Message, MessageReplyRef, User as UserType } from '../../types/chat';
import { storage } from '../../services/storage';
import { CameraCaptureModal } from './CameraCaptureModal';
import { ImageEditorModal } from './ImageEditorModal';
import { uploadPhotoToSupabase } from '../../services/storageUpload';

interface ChatAreaProps {
  chat: Chat;
  currentUser: UserType;
  onBack: () => void;
  onOpenContactInfo?: (contact: UserType) => void;
}

const BURST_PARTICLES = [
  { tx: '-38px', ty: '-34px', size: 'w-3 h-3', color: 'bg-blue-400' },
  { tx: '42px', ty: '-30px', size: 'w-2.5 h-2.5', color: 'bg-cyan-300' },
  { tx: '-52px', ty: '6px', size: 'w-2 h-2', color: 'bg-blue-300' },
  { tx: '54px', ty: '10px', size: 'w-3.5 h-3.5', color: 'bg-sky-400' },
  { tx: '-28px', ty: '34px', size: 'w-2.5 h-2.5', color: 'bg-cyan-400' },
  { tx: '30px', ty: '36px', size: 'w-2 h-2', color: 'bg-blue-500' },
  { tx: '0px', ty: '-44px', size: 'w-2.5 h-2.5', color: 'bg-sky-300' },
  { tx: '4px', ty: '42px', size: 'w-3 h-3', color: 'bg-blue-400' },
];

export const ChatArea: React.FC<ChatAreaProps> = ({
  chat,
  currentUser,
  onBack,
  onOpenContactInfo,
}) => {
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputText, setInputText] = useState('');
  const [isSendingText, setIsSendingText] = useState(false);
  const [fullscreenImage, setFullscreenImage] = useState<string | null>(null);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);

  // Image Editor & Drag/Drop state
  const [pendingEditImage, setPendingEditImage] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const dragCounterRef = useRef<number>(0);

  // Reply / Quote state
  const [replyingTo, setReplyingTo] = useState<MessageReplyRef | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);

  // Swipe-to-reply tracking per message
  const [swipingMsgId, setSwipingMsgId] = useState<string | null>(null);
  const [swipeOffset, setSwipeOffset] = useState<number>(0);
  const swipeStartRef = useRef<{ id: string; x: number; y: number; lockedAxis?: 'x' | 'y' } | null>(null);

  // Anchored Popover Menus (right beside message or beside trash icon)
  const [activeActionMessage, setActiveActionMessage] = useState<Message | null>(null);
  const [isDeleteChatConfirmOpen, setIsDeleteChatConfirmOpen] = useState(false);
  const longPressTimerRef = useRef<NodeJS.Timeout | null>(null);
  const trashMenuRef = useRef<HTMLDivElement | null>(null);

  // Bubble-burst animation state
  const [burstingMessageIds, setBurstingMessageIds] = useState<Set<string>>(new Set());

  // Unsaved Contact state
  const [isContactSaved, setIsContactSaved] = useState<boolean>(chat.isSaved !== false);
  const [isSaveModalOpen, setIsSaveModalOpen] = useState<boolean>(false);
  const [saveNameInput, setSaveNameInput] = useState<string>(
    chat.contact.name && chat.contact.name !== chat.contact.handle ? chat.contact.name : ''
  );
  const [isSaving, setIsSaving] = useState(false);

  // Email feedback (floating toast so it never shifts messages)
  const [isSendingEmail, setIsSendingEmail] = useState(false);
  const [emailFeedback, setEmailFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setIsContactSaved(chat.isSaved !== false);
    setSaveNameInput(
      chat.contact.name && chat.contact.name !== chat.contact.handle ? chat.contact.name : ''
    );
    setReplyingTo(null);
    setActiveActionMessage(null);
    setIsDeleteChatConfirmOpen(false);
  }, [chat.id, chat.isSaved, chat.contact.name]);

  // Close trash popover on outside click
  useEffect(() => {
    if (!isDeleteChatConfirmOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (trashMenuRef.current && !trashMenuRef.current.contains(e.target as Node)) {
        setIsDeleteChatConfirmOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isDeleteChatConfirmOpen]);

  const loadMessages = () => {
    const list = storage.getChatMessages(chat.id);
    setMessages(list);
    storage.markMessagesAsRead(chat.id, currentUser.id);
  };

  const scrollToBottom = (smooth = false) => {
    const container = messagesContainerRef.current;
    if (container) {
      if (smooth) {
        container.scrollTo({
          top: container.scrollHeight,
          behavior: 'smooth',
        });
      } else {
        container.scrollTop = container.scrollHeight;
      }
    }
    if (messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({
        behavior: smooth ? 'smooth' : 'auto',
        block: 'end',
      });
    }
  };

  useEffect(() => {
    loadMessages();
    scrollToBottom(false);
    const raf = requestAnimationFrame(() => scrollToBottom(false));
    const t1 = setTimeout(() => scrollToBottom(false), 50);
    const t2 = setTimeout(() => scrollToBottom(false), 150);

    const unsubscribe = storage.subscribe(() => {
      loadMessages();
    });

    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t1);
      clearTimeout(t2);
      unsubscribe();
    };
  }, [chat.id]);

  useEffect(() => {
    if (burstingMessageIds.size > 0) return;
    scrollToBottom(false);
    const t = setTimeout(() => scrollToBottom(false), 60);
    return () => clearTimeout(t);
  }, [messages.length, burstingMessageIds.size]);

  // Helper to convert any File/Blob image into DataURL and open the WhatsApp-style Image Editor
  const openImageFileInEditor = (file: File) => {
    if (!file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPendingEditImage(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  // Drag & Drop handlers on the chat container
  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    if (e.dataTransfer?.items && e.dataTransfer.items.length > 0) {
      setIsDraggingFile(true);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDraggingFile(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDraggingFile(false);

    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      const imageFile = Array.from(files).find((f) => f.type.startsWith('image/'));
      if (imageFile) {
        openImageFileInEditor(imageFile);
      }
    }
  };

  // Paste image directly into input
  const handleInputPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          openImageFileInEditor(file);
          break;
        }
      }
    }
  };

  // Gallery Photo Selected -> opens Editor
  const handleGalleryPhotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      openImageFileInEditor(file);
    }
    if (galleryInputRef.current) {
      galleryInputRef.current.value = '';
    }
  };

  // Send edited image from ImageEditorModal
  const handleSendEditedImage = async (finalDataUrl: string, caption: string) => {
    const currentReply = replyingTo || undefined;
    setPendingEditImage(null);
    setReplyingTo(null);
    setIsUploadingPhoto(true);
    try {
      const permanentUrl = await uploadPhotoToSupabase(finalDataUrl, currentUser.id);
      await storage.sendMessage({
        chatId: chat.id,
        senderId: currentUser.id,
        senderHandle: currentUser.handle,
        recipientId: chat.contact.id,
        type: 'image',
        mediaUrl: permanentUrl,
        photosAttached: permanentUrl,
        text: caption || '📷 Foto',
        replyTo: currentReply,
      });

      setTimeout(() => {
        scrollToBottom(true);
      }, 50);
    } catch (err) {
      console.error('Erro ao enviar imagem editada:', err);
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  // Save Unsaved Contact
  const handleConfirmSaveContact = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalName = saveNameInput.trim() || chat.contact.handle || 'Contato';
    setIsSaving(true);

    await storage.saveContact(currentUser.id, chat.contact.id, finalName);
    chat.isSaved = true;
    chat.contact.name = finalName;
    setIsContactSaved(true);
    setIsSaveModalOpen(false);
    setIsSaving(false);
  };

  // Send Text Message (with optional reply reference)
  const handleSendText = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!inputText.trim() || isSendingText) return;

    const textToSend = inputText.trim();
    const currentReply = replyingTo || undefined;
    setIsSendingText(true);
    setInputText('');
    setReplyingTo(null);

    try {
      await storage.sendMessage({
        chatId: chat.id,
        senderId: currentUser.id,
        senderHandle: currentUser.handle,
        recipientId: chat.contact.id,
        type: 'text',
        text: textToSend,
        replyTo: currentReply,
      });

      setTimeout(() => {
        scrollToBottom(true);
      }, 50);
    } finally {
      setIsSendingText(false);
    }
  };

  // Envia e-mail notificando o contato (floating toast feedback, sem empurrar mensagens)
  const handleSendEmailInvite = async () => {
    if (isSendingEmail) return;
    setIsSendingEmail(true);
    setEmailFeedback(null);
    try {
      const res = await storage.sendEmailCallInvite({
        senderId: currentUser.id,
        senderHandle: currentUser.handle,
        recipientId: chat.contact.id,
      });

      setEmailFeedback({
        type: res.success ? 'success' : 'error',
        message: res.message,
      });

      setTimeout(() => {
        setEmailFeedback(null);
      }, 5000);
    } catch {
      setEmailFeedback({
        type: 'error',
        message: 'Falha ao conectar com o serviço de e-mail.',
      });
      setTimeout(() => {
        setEmailFeedback(null);
      }, 5000);
    } finally {
      setIsSendingEmail(false);
    }
  };

  const formatMsgTime = (dateStr: string) => {
    const d = new Date(dateStr);
    return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  };

  // Set reply target cleanly
  const startReplyToMessage = (msg: Message) => {
    const senderName = msg.senderId === currentUser.id ? 'Você' : chat.contact.name;
    setReplyingTo({
      id: msg.id,
      senderName,
      type: msg.type,
      text: msg.text || (msg.type === 'image' ? 'Foto' : ''),
      mediaUrl: msg.mediaUrl || msg.photosAttached,
    });
    setActiveActionMessage(null);
    setTimeout(() => {
      textInputRef.current?.focus();
    }, 40);
  };

  const scrollToOriginalMessage = (targetId?: string) => {
    if (!targetId) return;
    const el = document.getElementById(`msg-row-${targetId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlightedMsgId(targetId);
      setTimeout(() => {
        setHighlightedMsgId((prev) => (prev === targetId ? null : prev));
      }, 1000);
    }
  };

  // Touch & Swipe-to-Reply + Long Press
  const handleMessageTouchStart = (e: React.TouchEvent, msg: Message) => {
    const touch = e.touches[0];
    swipeStartRef.current = { id: msg.id, x: touch.clientX, y: touch.clientY };

    longPressTimerRef.current = setTimeout(() => {
      swipeStartRef.current = null;
      setSwipingMsgId(null);
      setSwipeOffset(0);
      setActiveActionMessage(msg);
    }, 450);
  };

  const handleMessageTouchMove = (e: React.TouchEvent, msg: Message) => {
    const start = swipeStartRef.current;
    if (!start || start.id !== msg.id) return;

    const touch = e.touches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;

    if (!start.lockedAxis) {
      if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
        start.lockedAxis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
        if (longPressTimerRef.current) {
          clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = null;
        }
      }
    }

    if (start.lockedAxis === 'x' && dx > 0) {
      setSwipingMsgId(msg.id);
      setSwipeOffset(Math.min(72, dx * 0.75));
    }
  };

  const handleMessageTouchEnd = (msg: Message) => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }

    if (swipingMsgId === msg.id && swipeOffset >= 48) {
      startReplyToMessage(msg);
    }

    swipeStartRef.current = null;
    setSwipingMsgId(null);
    setSwipeOffset(0);
  };

  // Bubble-Burst Deletion Helper
  const triggerBurstDelete = (targetIds: string[], onCommit: () => Promise<void>) => {
    if (targetIds.length === 0) {
      onCommit();
      return;
    }

    setBurstingMessageIds((prev) => {
      const next = new Set(prev);
      targetIds.forEach((id) => next.add(id));
      return next;
    });

    setTimeout(async () => {
      await onCommit();
      setBurstingMessageIds((prev) => {
        const next = new Set(prev);
        targetIds.forEach((id) => next.delete(id));
        return next;
      });
    }, 460);
  };

  const handleDeleteMessageForEveryone = () => {
    if (!activeActionMessage) return;
    const targetId = activeActionMessage.id;
    setActiveActionMessage(null);
    triggerBurstDelete([targetId], () => storage.deleteMessage(targetId, true));
  };

  const handleDeleteMessageForMe = () => {
    if (!activeActionMessage) return;
    const targetId = activeActionMessage.id;
    setActiveActionMessage(null);
    triggerBurstDelete([targetId], () => storage.deleteMessage(targetId, false));
  };

  const handleDeleteEntireChat = () => {
    setActiveActionMessage(null);
    setIsDeleteChatConfirmOpen(false);
    const allIds = messages.map((m) => m.id);
    triggerBurstDelete(allIds, async () => {
      await storage.deleteChat(chat.id, currentUser.id, chat.contact.id);
      setMessages([]);
    });
  };

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="flex flex-col h-full min-h-0 w-full bg-[#F4F7FB] relative overflow-hidden select-text"
    >
      {/* Drag & Drop Image Overlay */}
      {isDraggingFile && (
        <div className="absolute inset-0 z-50 bg-blue-600/90 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-white animate-modal-backdrop pointer-events-none">
          <div className="w-20 h-20 rounded-3xl bg-white/20 border-2 border-dashed border-white flex items-center justify-center mb-4">
            <Upload className="w-9 h-9 text-white animate-bounce" />
          </div>
          <p className="text-lg font-bold tracking-tight">Solte a imagem aqui</p>
          <p className="text-xs text-blue-100 mt-1">
            Para cortar, riscar, escrever e adicionar descrição antes de enviar
          </p>
        </div>
      )}

      {/* Floating Email Toast (positioned over messages so it NEVER pushes messages up/down) */}
      {emailFeedback && (
        <div className="absolute top-[68px] left-1/2 -translate-x-1/2 z-40 w-[92%] max-w-md pointer-events-auto animate-popover-in">
          <div
            className={`px-4 py-2.5 rounded-2xl shadow-lg border text-xs font-medium flex items-center justify-between gap-3 backdrop-blur-md ${
              emailFeedback.type === 'success'
                ? 'bg-emerald-600/95 text-white border-emerald-500'
                : 'bg-amber-500/95 text-white border-amber-400'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Mail className="w-4 h-4 shrink-0" />
              <span className="truncate">{emailFeedback.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setEmailFeedback(null)}
              className="p-1 hover:bg-white/20 rounded-lg transition shrink-0 cursor-pointer"
              aria-label="Fechar aviso"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Chat Top Header - FIXO no topo */}
      <header className="sticky top-0 z-30 flex items-center justify-between px-4 py-3 bg-white border-b border-slate-200 shrink-0 shadow-xs">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="md:hidden min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center text-slate-600 hover:text-slate-900 hover:bg-slate-100 active:scale-95 rounded-xl transition cursor-pointer"
            aria-label="Voltar para lista de conversas"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          <div
            onClick={() => onOpenContactInfo && onOpenContactInfo(chat.contact)}
            className="flex items-center gap-3 cursor-pointer group min-w-0"
          >
            <div className="relative shrink-0">
              {chat.contact.avatar ? (
                <img
                  src={chat.contact.avatar}
                  alt={chat.contact.name}
                  className="w-10 h-10 rounded-full object-cover border border-slate-200"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-10 h-10 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400">
                  <User className="w-5 h-5" />
                </div>
              )}
            </div>

            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 group-hover:text-blue-600 transition leading-tight truncate">
                {chat.contact.name}
              </h2>
              <p className="text-xs text-blue-600 font-medium leading-tight mt-0.5 truncate">
                {chat.contact.handle}
              </p>
            </div>
          </div>
        </div>

        {/* Action icons - Enviar e-mail & Apagar conversa (com popover ancorado na lixeira) */}
        <div className="flex items-center gap-1 relative shrink-0" ref={trashMenuRef}>
          <button
            type="button"
            onClick={handleSendEmailInvite}
            disabled={isSendingEmail}
            title="Enviar e-mail chamando para a conversa"
            aria-label="Enviar e-mail chamando para a conversa"
            className="min-h-[40px] min-w-[40px] text-blue-600 hover:text-blue-700 hover:bg-blue-50 active:scale-95 rounded-xl transition cursor-pointer flex items-center justify-center disabled:opacity-50"
          >
            {isSendingEmail ? (
              <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
            ) : (
              <Mail className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setIsDeleteChatConfirmOpen((prev) => !prev)}
            title="Apagar conversa"
            aria-label="Apagar conversa"
            className={`min-h-[40px] min-w-[40px] rounded-xl transition cursor-pointer flex items-center justify-center active:scale-95 ${
              isDeleteChatConfirmOpen
                ? 'bg-rose-50 text-rose-600'
                : 'text-slate-400 hover:text-rose-600 hover:bg-rose-50'
            }`}
          >
            <Trash2 className="w-4 h-4" />
          </button>

          {/* Compact Anchored Confirmation Popover right beside the Trash icon */}
          {isDeleteChatConfirmOpen && (
            <div className="absolute right-0 top-full mt-2 w-64 bg-white rounded-2xl shadow-xl border border-slate-200/90 p-3.5 z-50 animate-menu-dropdown">
              <p className="text-xs font-bold text-slate-900">Apagar conversa?</p>
              <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                Deseja apagar todas as mensagens com {chat.contact.name}?
              </p>
              <div className="flex items-center justify-end gap-2 mt-3 pt-2.5 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsDeleteChatConfirmOpen(false)}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
                >
                  Não
                </button>
                <button
                  type="button"
                  onClick={handleDeleteEntireChat}
                  className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs rounded-xl shadow-xs transition flex items-center gap-1 cursor-pointer active:scale-95"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Sim, apagar</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </header>

      {/* UNSAVED CONTACT BANNER */}
      {!isContactSaved && (
        <div className="bg-blue-50 border-b border-blue-200 px-4 py-2.5 flex flex-col sm:flex-row items-center justify-between gap-2.5 shrink-0 z-20 shadow-xs">
          <div className="flex items-center gap-2 text-xs text-blue-900">
            <UserPlus className="w-4 h-4 text-blue-600 shrink-0" />
            <span>
              Este contato não está salvo na sua agenda ({chat.contact.handle || chat.contact.name}).
            </span>
          </div>
          <button
            type="button"
            onClick={() => setIsSaveModalOpen(true)}
            className="w-full sm:w-auto px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl shadow-xs transition flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Salvar Contato</span>
          </button>
        </div>
      )}

      {/* Transparent click-away backdrop when a message contextual popover is open */}
      {activeActionMessage && (
        <div
          onClick={() => setActiveActionMessage(null)}
          className="fixed inset-0 z-30"
        />
      )}

      {/* Messages Scroll View */}
      <div
        ref={messagesContainerRef}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-3.5"
      >
        {/* Contact Profile Card: Foto, Nome, Arroba e botão Enviar e-mail */}
        <div className="flex flex-col items-center justify-center my-4 px-2">
          <div className="w-full max-w-xs bg-white/95 backdrop-blur-sm border border-slate-200/90 rounded-2xl p-4 shadow-xs text-center transition-all">
            <div className="relative inline-block mb-2">
              {chat.contact.avatar ? (
                <img
                  src={chat.contact.avatar}
                  alt={chat.contact.name}
                  className="w-16 h-16 rounded-full object-cover border-2 border-blue-500 shadow-xs mx-auto"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-16 h-16 rounded-full bg-blue-50 border-2 border-blue-400 flex items-center justify-center text-blue-500 mx-auto">
                  <User className="w-8 h-8" />
                </div>
              )}
            </div>

            <h3 className="text-base font-bold text-slate-900 leading-tight">
              {chat.contact.name}
            </h3>
            <p className="text-xs font-semibold text-blue-600 mt-0.5">
              {chat.contact.handle}
            </p>

            <div className="mt-3.5 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={handleSendEmailInvite}
                disabled={isSendingEmail}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-semibold text-xs rounded-xl shadow-xs transition cursor-pointer disabled:opacity-60"
                title="Enviar e-mail chamando para a conversa"
              >
                {isSendingEmail ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Enviando e-mail...</span>
                  </>
                ) : (
                  <>
                    <Mail className="w-3.5 h-3.5 shrink-0" />
                    <span>Enviar e-mail</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {messages.map((msg, idx) => {
          const isOutgoing = msg.senderId === currentUser.id;
          const isPopoverOpen = activeActionMessage?.id === msg.id;
          const isBursting = burstingMessageIds.has(msg.id);
          const isSwiping = swipingMsgId === msg.id;
          const isHighlighted = highlightedMsgId === msg.id;
          const openPopoverUpward = idx >= messages.length - 2 && messages.length > 2;

          return (
            <div
              key={msg.id}
              id={`msg-row-${msg.id}`}
              className={`relative flex flex-col ${isOutgoing ? 'items-end' : 'items-start'} group ${
                isPopoverOpen ? 'z-40' : 'z-10'
              } ${!isBursting ? 'animate-message-enter' : ''}`}
            >
              {/* Swipe-to-Reply indicator icon */}
              {isSwiping && swipeOffset > 14 && (
                <div
                  style={{
                    opacity: Math.min(1, swipeOffset / 48),
                    transform: `scale(${Math.min(1.1, 0.7 + swipeOffset / 120)})`,
                  }}
                  className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-blue-600 text-white flex items-center justify-center shadow-md pointer-events-none transition-transform"
                >
                  <Reply className="w-4 h-4" />
                </div>
              )}

              <div
                style={
                  isSwiping
                    ? { transform: `translateX(${swipeOffset}px)`, transition: 'none' }
                    : { transform: 'translateX(0px)', transition: 'transform 0.22s cubic-bezier(0.16, 1, 0.3, 1)' }
                }
                className="relative flex items-center gap-1 max-w-[85%] sm:max-w-[70%]"
              >
                {/* Hover action icons (Outgoing: left side of bubble) */}
                {isOutgoing && !isBursting && (
                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        startReplyToMessage(msg);
                      }}
                      className="p-1.5 text-slate-400 hover:text-blue-600 rounded-lg hover:bg-slate-200/70 cursor-pointer"
                      title="Responder mensagem"
                    >
                      <Reply className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setActiveActionMessage(isPopoverOpen ? null : msg);
                      }}
                      className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-200/70 cursor-pointer"
                      title="Opções da mensagem"
                    >
                      <MoreVertical className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Message Bubble + Bubble Burst Particle Overlay */}
                <div className="relative">
                  {isBursting && (
                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-50">
                      {BURST_PARTICLES.map((p, pIdx) => (
                        <span
                          key={pIdx}
                          style={
                            {
                              '--tx': p.tx,
                              '--ty': p.ty,
                            } as React.CSSProperties
                          }
                          className={`absolute rounded-full ${p.size} ${p.color} animate-bubble-droplet shadow-xs`}
                        />
                      ))}
                    </div>
                  )}

                  <div
                    onTouchStart={(e) => handleMessageTouchStart(e, msg)}
                    onTouchMove={(e) => handleMessageTouchMove(e, msg)}
                    onTouchEnd={() => handleMessageTouchEnd(msg)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setActiveActionMessage(msg);
                    }}
                    className={`relative rounded-2xl px-3.5 py-2.5 shadow-xs transition-all select-text cursor-pointer ${
                      isOutgoing
                        ? 'bg-blue-600 text-white rounded-br-xs'
                        : 'bg-white text-slate-900 border border-slate-200/80 rounded-bl-xs'
                    } ${isBursting ? 'animate-bubble-pop' : ''} ${
                      isHighlighted ? 'animate-reply-flash' : ''
                    }`}
                  >
                    {/* Quoted Reply Block inside Bubble */}
                    {(msg.replyToText || msg.replyToMediaUrl || msg.replyToId) && (
                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          scrollToOriginalMessage(msg.replyToId);
                        }}
                        className={`mb-2 px-2.5 py-1.5 rounded-xl text-xs flex items-center gap-2 cursor-pointer transition ${
                          isOutgoing
                            ? 'bg-white/15 hover:bg-white/20 border border-white/20 text-white'
                            : 'bg-slate-100/90 hover:bg-slate-200/70 border border-slate-200 text-slate-800'
                        }`}
                      >
                        <Reply
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isOutgoing ? 'text-blue-100' : 'text-blue-600'
                          }`}
                        />
                        <div className="min-w-0 flex-1">
                          <p
                            className={`text-[11px] font-bold leading-tight truncate ${
                              isOutgoing ? 'text-blue-100' : 'text-blue-700'
                            }`}
                          >
                            {msg.replyToSenderName || 'Mensagem'}
                          </p>
                          <p
                            className={`text-[11px] truncate leading-tight mt-0.5 ${
                              isOutgoing ? 'text-blue-50/90' : 'text-slate-600'
                            }`}
                          >
                            {msg.replyToType === 'image' && (!msg.replyToText || msg.replyToText === '📷 Foto')
                              ? '📷 Foto'
                              : msg.replyToText || 'Mensagem'}
                          </p>
                        </div>
                        {msg.replyToMediaUrl && (
                          <img
                            src={msg.replyToMediaUrl}
                            alt="Miniatura"
                            className="w-8 h-8 rounded-lg object-cover shrink-0 border border-black/10"
                            referrerPolicy="no-referrer"
                          />
                        )}
                      </div>
                    )}

                    {/* 1. Text Message */}
                    {msg.type === 'text' && (
                      <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                        {msg.text}
                      </p>
                    )}

                    {/* 2. Photo / Image Message */}
                    {(msg.type === 'image' || !!msg.photosAttached) && (msg.mediaUrl || msg.photosAttached) && (
                      <div className="space-y-1.5">
                        <div
                          onClick={(e) => {
                            e.stopPropagation();
                            setFullscreenImage(msg.mediaUrl || msg.photosAttached || null);
                          }}
                          className="rounded-xl overflow-hidden cursor-pointer max-h-72 bg-slate-100 border border-black/5 hover:opacity-95 transition"
                        >
                          <img
                            src={msg.mediaUrl || msg.photosAttached}
                            alt="Foto enviada"
                            onLoad={() => scrollToBottom(false)}
                            className="w-full h-auto object-cover max-h-72 rounded-xl"
                            referrerPolicy="no-referrer"
                          />
                        </div>
                        {msg.text && msg.text !== '📷 Foto' && (
                          <p className="text-sm pt-1 leading-snug whitespace-pre-wrap break-words">
                            {msg.text}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Timestamp & Bolinha Status Indicator */}
                    <div
                      className={`flex items-center justify-end gap-1.5 text-[10px] mt-1 font-medium select-none ${
                        isOutgoing ? 'text-blue-100' : 'text-slate-400'
                      }`}
                    >
                      <span>{formatMsgTime(msg.timestamp)}</span>

                      {isOutgoing && (
                        <div className="flex items-center justify-center pl-0.5">
                          {msg.status === 'sending' ? null : msg.status === 'delivered' ? (
                            <span
                              title="Mensagem tocou no celular da pessoa"
                              className="w-2 h-2 rounded-full bg-white/70 border border-white/90 shrink-0 inline-block"
                            />
                          ) : (
                            <span
                              title="A pessoa viu a mensagem"
                              className="w-2 h-2 rounded-full bg-cyan-300 ring-1 ring-white/90 shadow-xs shrink-0 inline-block"
                            />
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Compact Contextual Popover RIGHT BESIDE the message */}
                  {isPopoverOpen && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className={`absolute z-50 w-48 bg-white rounded-2xl shadow-xl border border-slate-200/90 p-1.5 space-y-0.5 animate-popover-in ${
                        isOutgoing ? 'right-0' : 'left-0'
                      } ${openPopoverUpward ? 'bottom-full mb-2' : 'top-full mt-2'}`}
                    >
                      <button
                        type="button"
                        onClick={() => startReplyToMessage(msg)}
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-blue-50 hover:text-blue-700 rounded-xl transition text-left cursor-pointer"
                      >
                        <Reply className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        <span>Responder</span>
                      </button>

                      {isOutgoing && (
                        <button
                          type="button"
                          onClick={handleDeleteMessageForEveryone}
                          className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 rounded-xl transition text-left cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                          <span>Apagar para todos</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={handleDeleteMessageForMe}
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition text-left cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>Apagar para mim</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Hover action icons (Incoming: right side of bubble) */}
                {!isOutgoing && !isBursting && (
                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setActiveActionMessage(isPopoverOpen ? null : msg);
                      }}
                      className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-200/70 cursor-pointer"
                      title="Opções da mensagem"
                    >
                      <MoreVertical className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        startReplyToMessage(msg);
                      }}
                      className="p-1.5 text-slate-400 hover:text-blue-600 rounded-lg hover:bg-slate-200/70 cursor-pointer"
                      title="Responder mensagem"
                    >
                      <Reply className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}

        <div ref={messagesEndRef} />
      </div>

      {/* Input Footer (FIXO na base) */}
      <footer className="sticky bottom-0 z-30 p-3 sm:p-4 bg-white border-t border-slate-200 shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {/* Reply Preview Bar */}
        {replyingTo && (
          <div className="mb-2.5 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-2.5 animate-popover-in">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-blue-100 text-blue-600 flex items-center justify-center shrink-0">
                <Reply className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold text-blue-700 leading-tight truncate">
                  Respondendo a {replyingTo.senderName}
                </p>
                <p className="text-xs text-slate-600 truncate leading-tight mt-0.5">
                  {replyingTo.type === 'image' && (!replyingTo.text || replyingTo.text === '📷 Foto')
                    ? '📷 Foto'
                    : replyingTo.text}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {replyingTo.mediaUrl && (
                <img
                  src={replyingTo.mediaUrl}
                  alt="Foto citada"
                  className="w-9 h-9 rounded-lg object-cover border border-slate-200"
                  referrerPolicy="no-referrer"
                />
              )}
              <button
                type="button"
                onClick={() => setReplyingTo(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-lg transition cursor-pointer"
                title="Cancelar resposta"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Upload status */}
        {isUploadingPhoto && (
          <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 px-3 py-1.5 rounded-xl mb-2.5 animate-popover-in">
            <Loader2 className="w-4 h-4 animate-spin text-blue-600 shrink-0" />
            <span>Enviando imagem...</span>
          </div>
        )}

        {/* Standard Input Bar */}
        <form onSubmit={handleSendText} className="flex items-center gap-2">
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*"
            onChange={handleGalleryPhotoSelect}
            className="hidden"
          />

          <button
            type="button"
            onClick={() => setIsCameraOpen(true)}
            title="Tirar foto agora"
            aria-label="Tirar foto agora"
            disabled={isUploadingPhoto}
            className="p-2.5 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-xl transition cursor-pointer shrink-0 disabled:opacity-50"
          >
            <Camera className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => galleryInputRef.current?.click()}
            title="Adicionar foto da galeria"
            aria-label="Adicionar foto da galeria"
            disabled={isUploadingPhoto}
            className="p-2.5 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-xl transition cursor-pointer shrink-0 disabled:opacity-50"
          >
            <ImageIcon className="w-5 h-5" />
          </button>

          <div className="flex-1 relative">
            <input
              ref={textInputRef}
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onPaste={handleInputPaste}
              onFocus={() => {
                window.scrollTo(0, 0);
                setTimeout(() => scrollToBottom(true), 120);
              }}
              placeholder={replyingTo ? 'Escreva sua resposta...' : 'Digite uma mensagem...'}
              className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white transition"
            />
          </div>

          <button
            type="submit"
            disabled={!inputText.trim() || isUploadingPhoto}
            title="Enviar mensagem"
            className={`p-2.5 rounded-xl shadow-xs transition-transform active:scale-95 shrink-0 ${
              inputText.trim().length > 0 && !isUploadingPhoto
                ? 'bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white cursor-pointer'
                : 'bg-slate-100 text-slate-300 cursor-not-allowed border border-slate-200'
            }`}
          >
            <Send className="w-5 h-5" />
          </button>
        </form>
      </footer>

      {/* Modal para Salvar Contato com Nome */}
      {isSaveModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-modal-backdrop">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-sm w-full p-5 space-y-4 animate-modal-content">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-blue-600" />
                <h3 className="text-sm font-bold text-slate-900">Salvar Contato</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsSaveModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmSaveContact} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                  Arroba da Pessoa
                </label>
                <input
                  type="text"
                  value={chat.contact.handle}
                  disabled
                  className="w-full px-3 py-2 bg-slate-100 border border-slate-200 rounded-xl text-xs text-slate-500 font-medium cursor-not-allowed"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                  Nome para Salvar
                </label>
                <input
                  type="text"
                  value={saveNameInput}
                  onChange={(e) => setSaveNameInput(e.target.value)}
                  placeholder="Ex: Carlos Amigo"
                  autoFocus
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white transition"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsSaveModalOpen(false)}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-70"
                >
                  <Check className="w-4 h-4" />
                  <span>{isSaving ? 'Salvando...' : 'Salvar Contato'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Live Camera Modal -> envia foto capturada para o Editor estilo WhatsApp */}
      <CameraCaptureModal
        isOpen={isCameraOpen}
        onClose={() => setIsCameraOpen(false)}
        onCapturePhoto={(photoData) => {
          setIsCameraOpen(false);
          setPendingEditImage(photoData);
        }}
      />

      {/* WhatsApp-style Image Editor Modal (Cortar, Girar, Riscar, Escrever, Descrição) */}
      <ImageEditorModal
        imageSrc={pendingEditImage}
        onClose={() => setPendingEditImage(null)}
        onSend={handleSendEditedImage}
        replyingTo={replyingTo}
      />

      {/* Fullscreen Photo Lightbox Modal */}
      {fullscreenImage && (
        <div
          onClick={() => setFullscreenImage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/90 backdrop-blur-xs animate-modal-backdrop"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-4xl max-h-[90vh] flex flex-col items-center animate-modal-content"
          >
            <div className="absolute top-4 right-4 flex items-center gap-2 z-10">
              <a
                href={fullscreenImage}
                download="zapprogramacerto-imagem.jpg"
                className="p-2.5 bg-white/20 hover:bg-white/30 text-white rounded-full transition cursor-pointer"
                title="Baixar imagem"
              >
                <Download className="w-5 h-5" />
              </a>
              <button
                type="button"
                onClick={() => setFullscreenImage(null)}
                className="p-2.5 bg-white/20 hover:bg-white/30 text-white rounded-full transition cursor-pointer"
                title="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <img
              src={fullscreenImage}
              alt="Visualização de foto"
              className="max-w-full max-h-[85vh] object-contain rounded-xl shadow-2xl"
              referrerPolicy="no-referrer"
            />
          </div>
        </div>
      )}
    </div>
  );
};

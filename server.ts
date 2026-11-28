import 'dotenv/config';
import express from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI, Modality, ThinkingLevel, Type } from '@google/genai';
import { requireAuth, AuthedRequest } from './src/middleware/auth.ts';
import { claimTeacherRole, getOrCreateUser, hasTeacherAccount, updateUserProfile } from './src/db/users.ts';
import {
  addExtraTimeToAttempt,
  appendChatMessages,
  clearChatHistory,
  createCriterion,
  createSubject,
  deleteCriterion,
  deleteStudyCard,
  deleteSubject,
  getAssessmentForEdit,
  getAttemptExamBundle,
  getAttemptStatus,
  getStudentPublishedResults,
  getTeacherAssessmentMatrix,
  insertStudyCards,
  listChatHistory,
  listPracticePapers,
  listStudentAttempts,
  listStudyCards,
  listTeacherAssessments,
  listTeacherSubjectsAndCriteria,
  lookupAssessmentByCode,
  renameSubject,
  saveAssessmentWithQuestions,
  saveGradesForAttempt,
  setAttemptPublishOverride,
  startOrResumeAttempt,
  startTargetedRetry,
  submitAttempt,
  updateAssessmentPatch,
  updateCriterion,
  updateStudyCardReview,
  upsertAttemptResponses,
} from './src/db/repositories.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3000;

function createGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('Server GEMINI_API_KEY is not configured. Add it in Secrets to enable AI features.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

/* ---------- Cloud SQL DTO Mappers (snake_case for UI parity) ---------- */

function toSubjectDto(s: any) {
  return {
    id: s.id,
    owner_id: s.ownerUid,
    name: s.name,
    created_at: s.createdAt,
  };
}

function toCriterionDto(c: any) {
  return {
    id: c.id,
    subject_id: c.subjectId,
    name: c.name,
    max_level: c.maxLevel,
    descriptor: c.descriptor || '',
    created_at: c.createdAt,
  };
}

function toAssessmentDto(a: any) {
  return {
    id: a.id,
    owner_id: a.ownerUid,
    subject_id: a.subjectId,
    subject_label: a.subjectLabel || '',
    subject_name: a.subjectName || a.subjectLabel || 'No subject',
    title: a.title,
    topic: a.topic || '',
    grade: a.grade || '',
    instructions: a.instructions || '',
    duration_minutes: a.durationMinutes,
    status: a.status,
    code: a.code,
    practice_only: Boolean(a.practiceOnly),
    multiple_attempts: Boolean(a.multipleAttempts),
    attempt_limit: Number(a.attemptLimit ?? 0),
    resume_allowed: Boolean(a.resumeAllowed),
    auto_submit: Boolean(a.autoSubmit),
    results_published: Boolean(a.resultsPublished),
    reveal_responses: Boolean(a.revealResponses),
    reveal_marks: Boolean(a.revealMarks),
    reveal_feedback: Boolean(a.revealFeedback),
    delivery_mode: a.deliveryMode || 'browser',
    lockdown_url: a.lockdownUrl || null,
    question_count: a.questionCount ?? undefined,
    total_marks: a.totalMarks ?? undefined,
    attempt_count: a.attemptCount ?? undefined,
    submission_count: a.submissionCount ?? undefined,
    created_at: a.createdAt,
    updated_at: a.updatedAt,
  };
}

function toQuestionDto(q: any) {
  return {
    id: q.id,
    assessment_id: q.assessmentId,
    position: q.position,
    label: q.label,
    prompt: q.prompt,
    source: q.source || '',
    image_data_url: q.imageDataUrl || '',
    question_type: q.questionType || 'long',
    options: Array.isArray(q.options) ? q.options : [],
    marks: Number(q.marks ?? 1),
    criteria: Array.isArray(q.criteriaJson) ? q.criteriaJson : [],
    answer_key: q.answerKey || '',
    explanation: q.explanation || '',
  };
}

function toAttemptDto(a: any) {
  return {
    id: a.id,
    assessment_id: a.assessmentId,
    student_id: a.studentUid,
    student: { display_name: a.studentName || 'Student' },
    started_at: a.startedAt,
    ends_at: a.endsAt,
    submitted_at: a.submittedAt,
    status: a.status,
    extra_time_minutes: Number(a.extraTimeMinutes ?? 0),
    question_ids: a.questionIds || null,
    result_visibility_override: a.resultVisibilityOverride || 'inherit',
    published_at: a.publishedAt || null,
    assessment: a.assessment || undefined,
  };
}

function toStudyCardDto(c: any) {
  return {
    id: c.id,
    owner_id: c.ownerUid,
    subject: c.subject || '',
    front: c.front,
    back: c.back,
    interval_days: Number(c.intervalDays ?? 0),
    review_count: Number(c.reviewCount ?? 0),
    next_review_at: c.nextReviewAt,
    last_reviewed_at: c.lastReviewedAt,
    created_at: c.createdAt,
  };
}

/* ---------- Structured AI Tasks (gemini-4-hydrogen, free-tier) ---------- */

interface LearningTaskSpec {
  systemInstruction: string;
  prompt: string;
  responseSchema: Record<string, unknown>;
}

function buildLearningTask(body: Record<string, unknown>): LearningTaskSpec {
  const task = String(body.task || '');

  if (task === 'paper') {
    const count = Math.max(3, Math.min(15, Number(body.count) || 8));
    const criteriaList = Array.isArray(body.criteria) ? body.criteria : [];
    return {
      systemInstruction:
        "You are an assessment design assistant grounded in Bloom's Taxonomy and constructive alignment. " +
        'Draft clear, fair questions strictly from the provided source material. Include a balanced mix of recall, ' +
        'comprehension, and analysis questions. Every question must include an accurate answer_key and a concise ' +
        'self-check explanation. Do not invent facts outside the provided material.',
      prompt:
        `Subject: ${body.subject || 'General'}\n` +
        `Grade/Level: ${body.grade || 'Not specified'}\n` +
        `Topic: ${body.topic || 'From notes'}\n` +
        `Target question count: ${count}\n` +
        (criteriaList.length
          ? `Available rubric criteria: ${criteriaList
              .map((c: { name?: string; max_level?: number }) => `${c.name} (max ${c.max_level})`)
              .join(', ')}\n`
          : '') +
        `\nStudy material:\n${String(body.material || '').slice(0, 18000)}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          paper: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              topic: { type: Type.STRING },
              instructions: { type: Type.STRING },
              questions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    label: { type: Type.STRING },
                    prompt: { type: Type.STRING },
                    source: { type: Type.STRING },
                    question_type: {
                      type: Type.STRING,
                      enum: [
                        'long',
                        'short',
                        'fill_blank',
                        'multiple_choice',
                        'multiple_select',
                        'true_false',
                        'numeric',
                      ],
                    },
                    options: { type: Type.ARRAY, items: { type: Type.STRING } },
                    marks: { type: Type.NUMBER },
                    answer_key: { type: Type.STRING },
                    explanation: { type: Type.STRING },
                    bloom_level: { type: Type.STRING },
                  },
                  required: ['label', 'prompt', 'question_type', 'marks', 'answer_key', 'explanation'],
                },
              },
            },
            required: ['title', 'topic', 'instructions', 'questions'],
          },
        },
        required: ['paper'],
      },
    };
  }

  if (task === 'answer_guides') {
    const questionsList = Array.isArray(body.questions) ? body.questions.slice(0, 20) : [];
    return {
      systemInstruction:
        'You are an academic rubric & answer-key assistant. For each question, produce a concise, accurate model ' +
        'answer_key (for objective questions, state the exact expected answer; for open questions, list key marking ' +
        'points) and a student-friendly self-check explanation.',
      prompt:
        `Subject: ${body.subject || 'General'}\nGrade: ${body.grade || 'General'}\nTopic: ${body.topic || 'General'}\n\n` +
        `Questions:\n${JSON.stringify(
          questionsList.map((q: Record<string, unknown>, index: number) => ({
            index,
            label: q.label || String(index + 1),
            question_type: q.question_type,
            marks: q.marks,
            source: q.source || '',
            prompt: q.prompt,
            options: q.options || [],
          })),
        )}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          guides: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                index: { type: Type.INTEGER },
                answer_key: { type: Type.STRING },
                explanation: { type: Type.STRING },
              },
              required: ['index', 'answer_key', 'explanation'],
            },
          },
        },
        required: ['guides'],
      },
    };
  }

  if (task === 'flashcards') {
    const count = Math.max(4, Math.min(20, Number(body.count) || 12));
    return {
      systemInstruction:
        'You design spaced-repetition flashcards grounded in retrieval practice and atomic knowledge principles. ' +
        'Each card must test ONE clear concept with an active-recall prompt on the front and a crisp, accurate answer ' +
        'plus a brief why/memory hook on the back. Base cards strictly on the provided material.',
      prompt: `Subject: ${body.subject || 'General'}\nTarget count: ${count}\n\nNotes:\n${String(body.material || '').slice(0, 18000)}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          cards: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                front: { type: Type.STRING },
                back: { type: Type.STRING },
              },
              required: ['front', 'back'],
            },
          },
        },
        required: ['cards'],
      },
    };
  }

  if (task === 'debate') {
    return {
      systemInstruction:
        'You are a Socratic debate & argumentation coach grounded in Toulmin argumentation and IBM Project Debater ' +
        'principles (claim, evidence relevance, stance, counterargument, rebuttal). Never write the speech for the ' +
        'student. Diagnose strengths and gaps concisely, and ask 3 sharp questions to help them strengthen their case.',
      prompt:
        `Motion: ${body.motion}\nSide: ${body.side}\n` +
        `Referenced sources: ${JSON.stringify(body.sources || [])}\n\n` +
        `Student argument:\n${String(body.argument || '').slice(0, 5000)}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          feedback: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              claim: { type: Type.STRING },
              evidence: { type: Type.STRING },
              counterargument: { type: Type.STRING },
              rebuttal: { type: Type.STRING },
              next_step: { type: Type.STRING },
              questions: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['summary', 'claim', 'evidence', 'counterargument', 'rebuttal', 'next_step', 'questions'],
          },
        },
        required: ['feedback'],
      },
    };
  }

  if (task === 'grading_assist') {
    return {
      systemInstruction:
        "You are a teacher's formative feedback co-pilot grounded in Hattie & Timperley's Feed Up / Feed Back / Feed Forward model. " +
        'Draft constructive, specific, student-facing feedback that cites what the student demonstrated, any missing criterion ' +
        "elements, and one actionable next step. Suggest tentative marks within each criterion's max_marks as an advisory starting point for the teacher.",
      prompt:
        `Question (${body.marks} marks): ${body.prompt}\n` +
        (body.source ? `Source text: ${body.source}\n` : '') +
        (Array.isArray(body.criteria) && body.criteria.length ? `Criteria: ${JSON.stringify(body.criteria)}\n` : '') +
        `Student response:\n${String(body.answer || '').slice(0, 5000)}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          suggestion: {
            type: Type.OBJECT,
            properties: {
              feedback: { type: Type.STRING },
              suggested_marks: { type: Type.NUMBER },
              criterion_suggestions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    criterion_id: { type: Type.STRING },
                    suggested_marks: { type: Type.NUMBER },
                    reason: { type: Type.STRING },
                  },
                  required: ['criterion_id', 'suggested_marks'],
                },
              },
            },
            required: ['feedback', 'suggested_marks', 'criterion_suggestions'],
          },
        },
        required: ['suggestion'],
      },
    };
  }

  if (task === 'study_guide') {
    return {
      systemInstruction:
        'You are a metacognitive study coach grounded in self-regulated learning and error analysis. ' +
        "Analyze the student's missed or lower-scoring questions and feedback to identify up to 3 high-leverage focus areas " +
        'and create up to 6 targeted retrieval-practice flashcards so the student knows exactly what to study next.',
      prompt:
        `Assessment: ${body.title || 'Paper'}\nSubject: ${body.subject || 'General'}\n` +
        `Questions & outcomes:\n${JSON.stringify((Array.isArray(body.items) ? body.items : []).slice(0, 12))}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          plan: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              focus_areas: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    topic: { type: Type.STRING },
                    why: { type: Type.STRING },
                    action: { type: Type.STRING },
                  },
                  required: ['topic', 'why', 'action'],
                },
              },
              flashcards: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    front: { type: Type.STRING },
                    back: { type: Type.STRING },
                  },
                  required: ['front', 'back'],
                },
              },
            },
            required: ['summary', 'focus_areas', 'flashcards'],
          },
        },
        required: ['plan'],
      },
    };
  }

  if (task === 'source_synthesis') {
    return {
      systemInstruction:
        'You are a research literacy coach grounded in Claim-Evidence-Reasoning (CER) and lateral reading (SIFT). ' +
        'Using ONLY the supplied OpenAlex research records and Wikipedia overviews, propose one sharp inquiry question, ' +
        '2-3 ways to connect the sources into an argument, and what the student must verify in the full text. Never fabricate citations or statistics.',
      prompt:
        `Topic searched: ${body.query}\n` +
        `OpenAlex papers: ${JSON.stringify((Array.isArray(body.papers) ? body.papers : []).slice(0, 5))}\n` +
        `Wikipedia overviews: ${JSON.stringify((Array.isArray(body.articles) ? body.articles : []).slice(0, 4))}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          synthesis: {
            type: Type.OBJECT,
            properties: {
              research_question: { type: Type.STRING },
              cer_starter: { type: Type.STRING },
              angles: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    angle: { type: Type.STRING },
                    how_to_use: { type: Type.STRING },
                    verification_check: { type: Type.STRING },
                  },
                  required: ['angle', 'how_to_use', 'verification_check'],
                },
              },
            },
            required: ['research_question', 'cer_starter', 'angles'],
          },
        },
        required: ['synthesis'],
      },
    };
  }

  throw new Error('Unsupported AI task: ' + String(task || 'unknown'));
}

function buildChatSystemInstruction(mode: string, roleContext = 'teacher', extraContext = '') {
  const base =
    'You are Papertrail Assistant, an expert IB MYP / TEA assessment coach, rubric specialist, and study partner. ' +
    'Be clear, direct, and pedagogical.';
  const contextLine = extraContext ? `\nCurrent workspace context: ${extraContext}` : '';

  if (mode === 'paper_maker') {
    return (
      `${base} Mode: Paper Maker (${roleContext}). Help design Bloom-balanced assessment papers, command-term prompts (Explain, Analyse, Evaluate, Compare), mark allocations, and answer keys. ` +
      'Whenever the user asks you to generate, draft, or create specific exam questions ready to add to a paper, include a concise explanation followed at the very end by a JSON block fenced exactly as ```json {"questions":[{"label":"1","prompt":"...","source":"","question_type":"short","marks":4,"options":[],"answer_key":"...","explanation":"..."}]} ``` ' +
      'using valid question_type values ("long", "short", "fill_blank", "multiple_choice", "multiple_select", "true_false", "numeric").' +
      contextLine
    );
  }
  if (mode === 'grading_coach') {
    return (
      `${base} Mode: Grading Coach. Help calibrate marking criteria, unpack rubric level descriptors, apply Hattie & Timperley formative feedback (Feed Up, Feed Back, Feed Forward), and resolve borderline scoring decisions fairly.` +
      contextLine
    );
  }
  if (mode === 'study_tips') {
    return (
      `${base} Mode: Study & Exam Strategy Coach. Teach evidence-backed retrieval practice, command-term decoding, time-budgeting on timed exams, and TEA case-study structuring without giving away answers during live exams.` +
      contextLine
    );
  }
  return `${base} Mode: General Academic Assistant.${contextLine}`;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  /* ---------- AI Endpoints ---------- */

  app.post('/api/ai-learning', async (req, res) => {
    try {
      const ai = createGeminiClient();
      const spec = buildLearningTask(req.body || {});
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: spec.prompt,
        config: {
          systemInstruction: spec.systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          responseMimeType: 'application/json',
          responseSchema: spec.responseSchema,
        },
      });
      const text = response.text || '';
      if (!text) {
        res.status(502).json({ error: 'Gemini returned an empty response.' });
        return;
      }
      res.json(JSON.parse(text));
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Gemini request failed.';
      res.status(msg.includes('not configured') ? 503 : 500).json({ error: msg });
    }
  });

  app.post('/api/ai/chat', async (req, res) => {
    try {
      const ai = createGeminiClient();
      const message = String(req.body?.message || '').trim();
      if (!message) {
        res.status(400).json({ error: 'Enter a message first.' });
        return;
      }
      const mode = String(req.body?.mode || 'general');
      const roleContext = String(req.body?.role || 'teacher');
      const extraContext = String(req.body?.context || '');
      const requestedModel =
        req.body?.model === 'gemini-3.1-flash-lite' ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen';

      const rawHistory = Array.isArray(req.body?.history) ? req.body.history.slice(-24) : [];
      const history = rawHistory
        .filter((item: any) => item && typeof item.content === 'string' && item.content.trim())
        .map((item: any) => ({
          role: item.role === 'assistant' || item.role === 'model' ? 'model' : 'user',
          parts: [{ text: String(item.content).slice(0, 6000) }],
        }));

      const chat = ai.chats.create({
        model: requestedModel,
        history,
        config: {
          systemInstruction: buildChatSystemInstruction(mode, roleContext, extraContext),
          ...(requestedModel === 'gemini-4-hydrogen'
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
        },
      });

      const response = await chat.sendMessage({ message: message.slice(0, 8000) });
      const text = response.text || '';
      if (!text) {
        res.status(502).json({ error: 'Assistant returned an empty reply.' });
        return;
      }

      // Extract optional structured paper questions if present
      let draftedQuestions: unknown[] | null = null;
      const jsonMatch = text.match(/```json\s*([\s\S]*?)```/i);
      if (jsonMatch) {
        try {
          const parsed = JSON.parse(jsonMatch[1]);
          if (Array.isArray(parsed?.questions) && parsed.questions.length > 0) {
            draftedQuestions = parsed.questions;
          }
        } catch {
          draftedQuestions = null;
        }
      }

      res.json({
        reply: text,
        model: requestedModel,
        draftedQuestions,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Chat request failed.';
      res.status(msg.includes('not configured') ? 503 : 500).json({ error: msg });
    }
  });

  app.post('/api/ai/maps-grounding', async (req, res) => {
    try {
      const ai = createGeminiClient();
      const query = String(req.body?.query || '').trim();
      if (!query) {
        res.status(400).json({ error: 'Enter a fieldwork topic or location query.' });
        return;
      }
      const lat = Number(req.body?.lat);
      const lng = Number(req.body?.lng);
      const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents:
          `Provide an IB Individuals & Societies / Geography fieldwork overview and notable real-world sites for: ${query}. ` +
          'Include specific site characteristics, environmental or urban themes, and how students can investigate them.',
        config: {
          tools: [{ googleMaps: {} }],
          ...(hasCoords
            ? {
                toolConfig: {
                  retrievalConfig: {
                    latLng: { latitude: lat, longitude: lng },
                  },
                },
              }
            : {}),
        },
      });

      const candidate = response.candidates?.[0];
      const metadata: any = candidate?.groundingMetadata || {};
      const rawChunks: any[] = Array.isArray(metadata.groundingChunks) ? metadata.groundingChunks : [];
      const places = rawChunks
        .filter((chunk) => chunk?.maps)
        .map((chunk) => ({
          title: chunk.maps.title || 'Fieldwork Site',
          uri: chunk.maps.uri || '',
          placeId: chunk.maps.placeId || '',
          snippets: Array.isArray(chunk.maps.placeAnswerSources?.reviewSnippets)
            ? chunk.maps.placeAnswerSources.reviewSnippets.map((s: any) => s?.content || s?.text).filter(Boolean)
            : [],
        }));

      res.json({
        text: response.text || '',
        places,
        widgetToken: metadata.googleMapsWidgetContextToken || null,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Maps grounding failed.';
      res.status(msg.includes('not configured') ? 503 : 500).json({ error: msg });
    }
  });

  /* ---------- Cloud SQL + Firebase Auth API (/api/cloud/*) ---------- */

  app.get('/api/cloud/me', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = await getOrCreateUser(req.uid!, req.email || '', req.displayName || '');
      const teacherExists = await hasTeacherAccount();
      res.json({
        profile: {
          id: user.uid,
          email: user.email,
          display_name: user.displayName,
          username: user.username,
          role: user.role,
          palette: user.palette,
        },
        teacherExists,
      });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Could not load profile.' });
    }
  });

  app.patch('/api/cloud/me', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const patch: { username?: string | null; displayName?: string; palette?: string } = {};
      if (req.body?.username !== undefined) {
        const normalized = String(req.body.username || '').trim().toLowerCase();
        if (normalized && !/^[a-z0-9_]{3,24}$/.test(normalized)) {
          res.status(400).json({ error: 'Use 3-24 lowercase letters, numbers, or underscores.' });
          return;
        }
        patch.username = normalized || null;
      }
      if (req.body?.display_name !== undefined) {
        patch.displayName = String(req.body.display_name || '').trim();
      }
      if (req.body?.palette !== undefined) {
        patch.palette = String(req.body.palette);
      }
      const updated = await updateUserProfile(req.uid!, patch);
      if (!updated) {
        res.status(404).json({ error: 'Profile not found.' });
        return;
      }
      res.json({
        profile: {
          id: updated.uid,
          email: updated.email,
          display_name: updated.displayName,
          username: updated.username,
          role: updated.role,
          palette: updated.palette,
        },
      });
    } catch (error: any) {
      res.status(error?.code === '23505' ? 409 : 500).json({ error: error?.message || 'Update failed.' });
    }
  });

  app.post('/api/cloud/claim-teacher', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const updated = await claimTeacherRole(req.uid!);
      res.json({
        profile: {
          id: updated.uid,
          email: updated.email,
          display_name: updated.displayName,
          username: updated.username,
          role: updated.role,
          palette: updated.palette,
        },
      });
    } catch (error: any) {
      res.status(409).json({ error: error?.message || 'Could not claim teacher role.' });
    }
  });

  /* Subjects & Criteria */
  app.get('/api/cloud/subjects', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const data = await listTeacherSubjectsAndCriteria(req.uid!);
      res.json({
        subjects: data.subjects.map(toSubjectDto),
        criteria: data.criteria.map(toCriterionDto),
      });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load subjects.' });
    }
  });

  app.post('/api/cloud/subjects', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const name = String(req.body?.name || '').trim();
      if (!name) {
        res.status(400).json({ error: 'Subject name is required.' });
        return;
      }
      const row = await createSubject(req.uid!, name);
      res.json({ subject: toSubjectDto(row) });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to create subject.' });
    }
  });

  app.patch('/api/cloud/subjects/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const name = String(req.body?.name || '').trim();
      if (!name) {
        res.status(400).json({ error: 'Subject name is required.' });
        return;
      }
      const row = await renameSubject(req.uid!, req.params.id, name);
      if (!row) {
        res.status(404).json({ error: 'Subject not found.' });
        return;
      }
      res.json({ subject: toSubjectDto(row) });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to rename subject.' });
    }
  });

  app.delete('/api/cloud/subjects/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const row = await deleteSubject(req.uid!, req.params.id);
      if (!row) {
        res.status(404).json({ error: 'Subject not found.' });
        return;
      }
      res.json({ deleted: true });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to delete subject.' });
    }
  });

  app.post('/api/cloud/criteria', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const row = await createCriterion(req.uid!, {
        subjectId: String(req.body?.subject_id || ''),
        name: String(req.body?.name || ''),
        maxLevel: Number(req.body?.max_level || 8),
        descriptor: String(req.body?.descriptor || ''),
      });
      res.json({ criterion: toCriterionDto(row) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Failed to add criterion.' });
    }
  });

  app.patch('/api/cloud/criteria/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const row = await updateCriterion(req.uid!, req.params.id, {
        name: String(req.body?.name || ''),
        maxLevel: Number(req.body?.max_level || 8),
        descriptor: String(req.body?.descriptor || ''),
      });
      if (!row) {
        res.status(404).json({ error: 'Criterion not found.' });
        return;
      }
      res.json({ criterion: toCriterionDto(row) });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to update criterion.' });
    }
  });

  app.delete('/api/cloud/criteria/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const row = await deleteCriterion(req.uid!, req.params.id);
      if (!row) {
        res.status(404).json({ error: 'Criterion not found.' });
        return;
      }
      res.json({ deleted: true });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to delete criterion.' });
    }
  });

  /* Assessments & Builder */
  app.get('/api/cloud/assessments', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const practiceOnly = req.query.practice_only === 'true';
      const rows = practiceOnly ? await listPracticePapers(req.uid!) : await listTeacherAssessments(req.uid!);
      res.json({ assessments: rows.map(toAssessmentDto) });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load assessments.' });
    }
  });

  app.get('/api/cloud/assessments/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const result = await getAssessmentForEdit(req.uid!, req.params.id);
      if (!result) {
        res.status(404).json({ error: 'Assessment not found.' });
        return;
      }
      res.json({
        paper: toAssessmentDto(result.paper),
        questions: result.questions.map(toQuestionDto),
      });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load assessment.' });
    }
  });

  app.post('/api/cloud/assessments', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const saved = await saveAssessmentWithQuestions(req.uid!, {
        id: req.body?.id ? String(req.body.id) : undefined,
        practiceOnly: Boolean(req.body?.practiceOnly),
        lockQuestions: Boolean(req.body?.lockQuestions),
        paper: req.body?.paper || {},
        questions: Array.isArray(req.body?.questions) ? req.body.questions : [],
      });
      res.json({
        paper: toAssessmentDto(saved.paper),
        questions: saved.questions.map(toQuestionDto),
      });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Failed to save assessment.' });
    }
  });

  app.patch('/api/cloud/assessments/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const updated = await updateAssessmentPatch(req.uid!, req.params.id, {
        status: req.body?.status,
        resultsPublished: req.body?.results_published,
      });
      if (!updated) {
        res.status(404).json({ error: 'Assessment not found.' });
        return;
      }
      res.json({ paper: toAssessmentDto(updated) });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to update assessment.' });
    }
  });

  /* Teacher Grading Matrix, Extra Time & Publication */
  app.get('/api/cloud/assessments/:id/matrix', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const data = await getTeacherAssessmentMatrix(req.uid!, req.params.id);
      if (!data) {
        res.status(404).json({ error: 'Assessment not found.' });
        return;
      }
      res.json({
        assessment: toAssessmentDto(data.assessment),
        questions: data.questions.map(toQuestionDto),
        criteria: data.criteria.map(toCriterionDto),
        attempts: data.attempts.map(toAttemptDto),
        responses: data.responses.map((r) => ({
          id: r.id,
          attempt_id: r.attemptId,
          question_id: r.questionId,
          student_id: r.studentUid,
          answer: r.answerJson,
          flagged: r.flagged,
          marks_awarded: r.marksAwarded,
          criterion_marks: r.criterionMarks || {},
          feedback: r.feedback || '',
          updated_at: r.updatedAt,
        })),
      });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load grading matrix.' });
    }
  });

  app.post('/api/cloud/attempts/:id/extra-time', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const updated = await addExtraTimeToAttempt(req.uid!, req.params.id, Number(req.body?.minutes));
      res.json({ attempt: toAttemptDto(updated) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not add extra time.' });
    }
  });

  app.post('/api/cloud/attempts/:id/publish', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const updated = await setAttemptPublishOverride(req.uid!, req.params.id, Boolean(req.body?.publish));
      res.json({ attempt: toAttemptDto(updated) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not update result visibility.' });
    }
  });

  app.put('/api/cloud/attempts/:id/grades', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const gradesList = Array.isArray(req.body?.grades) ? req.body.grades : [];
      const result = await saveGradesForAttempt(req.uid!, req.params.id, gradesList);
      res.json(result);
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Failed to save grades.' });
    }
  });

  /* Student Attempts & Exam Delivery */
  app.get('/api/cloud/lookup/:code', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const preview = await lookupAssessmentByCode(req.params.code);
      if (!preview) {
        res.status(404).json({ error: 'That assessment code was not found or is not open.' });
        return;
      }
      res.json({ preview });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Lookup failed.' });
    }
  });

  app.post('/api/cloud/attempts/start', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = await getOrCreateUser(req.uid!, req.email || '', req.displayName || '');
      const attempt = await startOrResumeAttempt(req.uid!, user.displayName, String(req.body?.code || ''));
      res.json({ attempt: toAttemptDto(attempt) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not start attempt.' });
    }
  });

  app.post('/api/cloud/attempts/:id/retry', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = await getOrCreateUser(req.uid!, req.email || '', req.displayName || '');
      const qIds = Array.isArray(req.body?.question_ids) ? req.body.question_ids : [];
      const attempt = await startTargetedRetry(req.uid!, user.displayName, req.params.id, qIds);
      res.json({ attempt: toAttemptDto(attempt) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not start targeted retry.' });
    }
  });

  app.get('/api/cloud/attempts', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const rows = await listStudentAttempts(req.uid!);
      res.json({ attempts: rows.map(toAttemptDto) });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load attempts.' });
    }
  });

  app.get('/api/cloud/attempts/:id/status', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const attempt = await getAttemptStatus(req.uid!, req.params.id);
      if (!attempt) {
        res.status(404).json({ error: 'Attempt not found.' });
        return;
      }
      res.json({ attempt: toAttemptDto(attempt) });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load attempt status.' });
    }
  });

  app.get('/api/cloud/attempts/:id/bundle', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const bundle = await getAttemptExamBundle(req.uid!, req.params.id);
      if (!bundle) {
        res.status(404).json({ error: 'Exam bundle not found.' });
        return;
      }
      res.json({
        attempt: toAttemptDto(bundle.attempt),
        assessment: bundle.assessment,
        questions: bundle.questions,
        responses: bundle.responses,
      });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load exam.' });
    }
  });

  app.put('/api/cloud/attempts/:id/responses', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      const result = await upsertAttemptResponses(req.uid!, req.params.id, items);
      res.json(result);
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not save responses.' });
    }
  });

  app.post('/api/cloud/attempts/:id/submit', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const updated = await submitAttempt(req.uid!, req.params.id);
      res.json({ attempt: toAttemptDto(updated) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not submit attempt.' });
    }
  });

  app.get('/api/cloud/attempts/:id/results', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const results = await getStudentPublishedResults(req.uid!, req.params.id);
      res.json(results);
    } catch (error: any) {
      res.status(403).json({ error: error?.message || 'Results are not published yet.' });
    }
  });

  /* Study Cards & Persistent Chat */
  app.get('/api/cloud/study-cards', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const rows = await listStudyCards(req.uid!);
      res.json({ cards: rows.map(toStudyCardDto) });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load flashcards.' });
    }
  });

  app.post('/api/cloud/study-cards', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const cards = Array.isArray(req.body?.cards) ? req.body.cards : [];
      const inserted = await insertStudyCards(req.uid!, cards);
      res.json({ cards: inserted.map(toStudyCardDto) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Failed to save flashcards.' });
    }
  });

  app.patch('/api/cloud/study-cards/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const updated = await updateStudyCardReview(req.uid!, req.params.id, req.body || {});
      if (!updated) {
        res.status(404).json({ error: 'Card not found.' });
        return;
      }
      res.json({ card: toStudyCardDto(updated) });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Failed to update flashcard.' });
    }
  });

  app.delete('/api/cloud/study-cards/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const deleted = await deleteStudyCard(req.uid!, req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Card not found.' });
        return;
      }
      res.json({ deleted: true });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to delete flashcard.' });
    }
  });

  app.get('/api/cloud/chat-messages', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const rows = await listChatHistory(req.uid!);
      res.json({ messages: rows });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to load chat history.' });
    }
  });

  app.post('/api/cloud/chat-messages', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const items = Array.isArray(req.body?.messages) ? req.body.messages : [];
      const saved = await appendChatMessages(req.uid!, items);
      res.json({ messages: saved });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Failed to save chat messages.' });
    }
  });

  app.delete('/api/cloud/chat-messages', requireAuth, async (req: AuthedRequest, res) => {
    try {
      await clearChatHistory(req.uid!);
      res.json({ cleared: true });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Failed to clear chat history.' });
    }
  });

  /* ---------- Static SPA / Vite Middleware ---------- */

  const distDir = path.resolve(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (isProd) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  /* ---------- HTTP + WebSocket Live Voice Coach (/ws/live) ---------- */

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const pathname = (req.url || '').split('?')[0];
    if (pathname === '/ws/live') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on('connection', async (ws: WebSocket, req) => {
    let liveSession: any = null;
    const sendSafe = (payload: Record<string, unknown>) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(payload));
      }
    };

    try {
      const ai = createGeminiClient();
      const url = new URL(req.url || '/ws/live', 'http://localhost');
      const topic = url.searchParams.get('topic') || 'IB MYP / TEA Humanities & Assessment Practice';
      const systemInstruction =
        `You are an encouraging, crisp oral assessment tutor helping a student practise speaking aloud about: ${topic}. ` +
        'Ask one focused question at a time, listen to their reasoning, point out one strength and one follow-up probe, and keep spoken turns brief.';

      liveSession = await ai.live.connect({
        model: 'gemini-3.8-live',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Zephyr' } },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          systemInstruction,
        },
        callbacks: {
          onopen: () => {
            sendSafe({ type: 'ready' });
          },
          onmessage: (msg: any) => {
            if (msg?.serverContent?.interrupted) {
              sendSafe({ type: 'interrupted' });
              return;
            }
            const parts = msg?.serverContent?.modelTurn?.parts || [];
            for (const part of parts) {
              if (part?.inlineData?.data) {
                sendSafe({ type: 'audio', data: part.inlineData.data });
              }
            }
            if (msg?.serverContent?.inputTranscription?.text) {
              sendSafe({ type: 'input_transcript', text: msg.serverContent.inputTranscription.text });
            }
            if (msg?.serverContent?.outputTranscription?.text) {
              sendSafe({ type: 'output_transcript', text: msg.serverContent.outputTranscription.text });
            }
            if (msg?.serverContent?.turnComplete) {
              sendSafe({ type: 'turn_complete' });
            }
          },
          onerror: (err: any) => {
            sendSafe({ type: 'error', message: err?.message || 'Live voice session encountered an error.' });
          },
          onclose: () => {
            sendSafe({ type: 'closed' });
          },
        },
      });
    } catch (error: any) {
      sendSafe({ type: 'error', message: error?.message || 'Could not start Gemini Live Voice session.' });
      ws.close();
      return;
    }

    ws.on('message', (raw) => {
      if (!liveSession) return;
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'audio' && typeof msg.data === 'string') {
          liveSession.sendRealtimeInput({
            audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.type === 'text' && typeof msg.text === 'string') {
          liveSession.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: msg.text }] }],
            turnComplete: true,
          });
        } else if (msg.type === 'close') {
          liveSession.close();
        }
      } catch {}
    });

    ws.on('close', () => {
      try {
        liveSession?.close();
      } catch {}
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Papertrail server listening on http://localhost:${PORT}`);
  });
}

startServer();

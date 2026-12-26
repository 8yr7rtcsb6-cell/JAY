# Privacy

JAY Mark I, version 0.1.0, public beta.

**In short:** your work stays on your computer, encrypted. JAY has no telemetry, no analytics, no adverts and no update check. It contacts a service only when you connect it or ask for something that needs it. **Settings → Privacy** always shows what can leave your computer right now.

## What JAY keeps on your computer

| What | How |
|---|---|
| Conversations, projects, designs, memories, councils | Encrypted with a key that only your password or recovery code opens |
| API keys, sign-ins, keys of machines | The same, and again by your system's credential store where it has one |
| 3D models, STEP files and machine files | Encrypted, read-only copies |
| Your settings, limits and usage counts | Encrypted. Usage has numbers and no text |
| Your password | Never. Only a hash made with Argon2id |
| The security log | Sign-ins and changes to accounts, without anything you wrote |
| What went wrong | Errors without keys, file contents or what you typed |
| Speech models and voices | Not encrypted. They are the same for everyone |

Dates, sizes and the number of saved things can be read without the password. While FreeCAD, Blender or OrcaSlicer work on a job, its files are readable in a folder that is emptied afterwards.

**Never kept:** camera pictures, sound, what your screen shows, and the text of documents JAY reads. A photo you save yourself is an ordinary file.

## What can leave your computer, and when

| Who gets something | What | Only when |
|---|---|---|
| Ollama, on this computer by default | Your messages | You chat. If you enter the address of another computer, they go there |
| Claude, ChatGPT, Gemini, Grok, DeepSeek, Mistral, Groq, OpenRouter | The message, the chat so far, and pictures or documents you add for that model | You connected the service and picked or authorised one of its models |
| Supabase | Your email address, your plan, and the cloud copy | You sign in online. The copy goes only if you switch it on |
| Google or Apple | That you sign in to JAY | You choose their button |
| Hugging Face | Which speech files you want | You press Download |
| npm | Package names and a few search words | You let JAY build a skill with packages, or look for updates |
| Websites a skill uses | What the skill sends | You approved that site for that skill |
| Machines and cameras on your network | Commands and files for that machine | Forge is open |
| Websites in your browser | What any browser sends | You click a link or ask JAY to open one |

Everyone in this list also sees your internet address, as with any connection. What they do with what they get is in their own privacy terms.

**Local-only mode** in **Settings → Privacy** switches all of this off, except for machines on your own network and links you click.

## Camera, microphone and screen

- **Camera:** starts when you click it. Hand tracking runs on your computer. A picture leaves it only if you add it to a message **and** choose a paid model for it, each time anew
- **Microphone:** starts when you click it, or stays on if you switch on “Hey JAY”. Speech becomes text on your computer. Sound is never sent anywhere, unless you set up your own Whisper server
- **Screen:** off until you turn it on. JAY gets only the window or screen you pick, and only with a message
- **Switches** under **Settings → Privacy** block the camera and the microphone completely

## Your files

JAY sees only the folders you allow under **Computer**, and starts only the applications you approve. It can't delete files or run commands. **Activity** lists everything it did.

## AI and your data

- Local models learn nothing from you. Whether a paid service trains on your messages is in its terms
- Your saved memories go to paid services only if you allow it. Earlier conversations and projects never do
- No AI model sees your API keys, your passwords or your machines

## The online account and the cloud copy

They are optional. Whoever runs JAY's Supabase project can see your email address, your plan and the dates of your sign-ins. **The cloud copy is not end-to-end encrypted:** other users can't read it, but whoever runs the project could. If that bothers you, don't use it, or use a project of your own.

## Your choices

- **See it:** everything JAY keeps about you is under **Memory**, and can be searched and edited
- **Take it along:** export it as Markdown or JSON, or save a full backup
- **Delete it:** one thing, one kind, or everything. Deleting for good also reaches older versions and backups on this computer. The bin empties itself after 30 days
- **Delete the cloud copy** under **Settings → Cloud copy**. To delete the online account itself, ask whoever runs JAY's Supabase project. JAY can't do that yet
- **Delete the account on this computer** under **Settings → Your account**

## What JAY can't protect you from

Someone who controls your computer's own user account, or malware running there, can change JAY itself or watch you type. Files you export are readable. Keep your computer locked and updated, and its disk encrypted.

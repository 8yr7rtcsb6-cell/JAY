# Troubleshooting

JAY Mark I, version 0.7.0, public beta. JAY tries to say what went wrong and what to do. This page is for when that isn't enough.

## JAY doesn't start

- **Windows or macOS blocks it.** That is because this beta isn't signed. See [Installation](INSTALLATION.md)
- **Linux: nothing happens, or it mentions a sandbox.** Install the `.deb` or `.rpm` instead of the `.tar.gz`, and don't start JAY as root. Don't use `--no-sandbox`
- **It says that JAY can't start.** After three failed starts JAY opens in safe mode. If even that fails, install JAY again over this one. Your work stays
- **The window is empty or flickers.** Update your graphics driver, then restart

## I can't sign in

- **Forgot your password?** Choose **Forgot password?** and use a link in an email or your recovery code. That opens the account. Your work on each computer is locked with the password from before, so JAY asks for that one, or for the recovery code you saved on that computer. Without either, nobody can open the work there
- **“Your password changed.”** You changed it on another computer. Enter the old one once, and from then on the new one opens both
- **The email doesn't come.** Look in the spam folder. JAY never says whether an address has an account. While whoever runs JAY hasn't connected a mail server, no email arrives: use the recovery code
- **“Couldn’t reach JAY’s server.”** Accounts that were used on this computer before still open. A new computer needs the internet once
- **You have to wait?** After five wrong tries there is a pause that grows to 15 minutes. Closing JAY doesn't shorten it
- **It says the computer's key can't be opened.** Unlock your keychain or keyring and try again, before you agree to a new key

## JAY doesn't answer

- **“I can’t reach Ollama.”** Start Ollama. JAY notices within a few seconds. If you changed its address, check it under **Settings → Local AI**
- **“Ollama stopped before it was done.”** It often runs out of memory. Close other programs, or pick a smaller model
- **It is very slow.** Without a fast graphics card, a 4B model writes a few words a second. Try a smaller one, and don't use Council Mode for quick questions
- **Its answers are wrong or odd.** Small models make things up. Check what matters, and try a larger one

## A paid service refuses

| JAY says | What to do |
|---|---|
| didn’t accept your API key | Create a new key on the service's site, copy it, press **Replace key** |
| is out of credit | Add credit on the service's site. A ChatGPT or Claude subscription doesn't include API use |
| is limiting your requests | Wait a minute, or let a local model answer |
| could go over your limit | That is JAY's own limit. Change it under **Settings → Usage and limits** |
| I don’t know what it costs | Enter the price beside the model, or remove the limits |
| the connection broke off | The reply isn't complete. Press **Try again** |

## 3D views

- **“The graphics card didn’t give JAY a 3D picture”:** close other apps or browser tabs with 3D or video, and press **Try again**. If that doesn’t help, restart JAY
- **“This part of JAY stopped working”:** press **Open it again**. The line below it says what went wrong. Please send that line along when you report the problem. ULTRON, the pulse at the top right, keeps it as well

## Camera and hands

- **No picture:** close other programs that use the camera. Look at **Settings → Privacy**, and at your system's own camera permission
- **JAY misses my hand:** use more light, keep the whole hand in view and press **Calibrate**
- **The skeleton lags:** close other programs, or pick a lower camera resolution

## Microphone and voice

- **JAY hears nothing:** test the microphone under **Settings → Voice**. Check your system's permission too
- **“Hey JAY” doesn't react or reacts to others:** it isn't perfect. Speak clearly, or press the microphone
- **JAY interrupts itself:** use headphones, or switch off **Let me talk over JAY**

## 3D

- **A file is refused:** JAY says why. The limits are 200 MB and 2 million triangles. Simplify the model first, for example in Blender
- **It is slow:** choose **Automatic** or **Fast** under **Settings → 3D quality**. Models above about 500,000 triangles need a real graphics card
- **A model has the wrong size:** STL, OBJ and PLY don't say their unit. Correct it in the details of the model
- **A CAD step is marked:** JAY's engine couldn't do it, and says why. Try a smaller size, fewer edges at once, or another order of the steps
- **A STEP file isn't read, or parts are missing:** JAY's engine doesn't know every kind of surface yet. Saving the file as AP214 in the other program can help

## Pictures and videos

- **It takes very long:** JAY says below the button which graphics card it uses, or that it found none. Without one the processor does everything. Choose **Quick** and two seconds
- **There isn't enough memory:** close other programs, above all Ollama with a large model. Then try a lower quality or a shorter video
- **The program couldn't be started on Windows:** it needs Microsoft's free [Visual C++ Redistributable](https://aka.ms/vs/17/release/vc_redist.x64.exe)
- **The download stops:** press **Download** again. JAY goes on where it stopped and checks every file

## Machines

- **JAY can't reach a machine:** both have to be on the same network. Open the machine's address in your browser to check it
- **It can't be started:** JAY names the reason. An error or emergency stop can only be cleared by a person at the machine
- **“didn’t confirm that it stopped”:** use the stop on the machine itself, at once

## My work looks wrong or is gone

- **Undo** with `Ctrl+Z`, or open **Projects**, choose the project and **Go back** to an older version
- **Deleted work** is in the bin for 30 days: **Memory → Stored data**
- **JAY says the library was damaged:** it went back to the newest good backup. The damaged file is kept for 30 days. If your disk caused it, save a full backup on another disk
- **Another computer has something else:** check that the cloud copy is on there, under **Settings → Cloud copy**

## Tell somebody about a problem

The pulse icon in the title bar opens **ULTRON**. Open the problem and save a report. It has the error and the place in JAY's code, and no passwords, keys or work of yours. Read it before you pass it on.

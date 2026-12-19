/* Miragem build for Roku TV (static musl ARMv7) */
#define SFTPSERVER_PATH "/tmp/miragem/ssh/bin/sftp-server"
#define DEFAULT_PATH "/tmp/miragem/ssh/bin:/usr/bin:/bin"
#define DEFAULT_ROOT_PATH "/tmp/miragem/ssh/bin:/usr/sbin:/usr/bin:/sbin:/bin"
#define DO_MOTD 0
#define MIRAGEM_SSH_HOME "/tmp/miragem/ssh/home"
#define MIRAGEM_SSH_PASSWORD_FILE "/tmp/miragem/ssh/shadow"
/* Sem forwarding/agent na TV (menos superficie de ataque e sem set*id) */
#define DROPBEAR_SVR_LOCALTCPFWD 0
#define DROPBEAR_SVR_REMOTETCPFWD 0
#define DROPBEAR_SVR_LOCALSTREAMFWD 0
#define DROPBEAR_SVR_REMOTESTREAMFWD 0
#define DROPBEAR_SVR_AGENTFWD 0

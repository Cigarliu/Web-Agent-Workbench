// Usage: ./scan pairs.bin 17. Each record is two little-endian uint32 values.
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <errno.h>

int main(int argc, char **argv) {
    if (argc != 3 || !argv[2][0] || argv[2][0] == '-') {
        fputs("Usage: ./scan pairs.bin key\n", stderr);
        return 2;
    }
    char *end;
    errno = 0;
    unsigned long key = strtoul(argv[2], &end, 10);
    if (errno || *end || key > UINT32_MAX) {
        fputs("Invalid key\n", stderr);
        return 2;
    }
    FILE *fp = fopen(argv[1], "rb");
    if (!fp) { perror("Cannot open input"); return 3; }
    uint32_t data[2048];
    uint64_t sum = 0;
    size_t n;
    while ((n = fread(data, 1, sizeof data, fp)) > 0) {
        if (n % 8 != 0) {
            fputs("Incomplete record\n", stderr);
            fclose(fp);
            return 4;
        }
        for (size_t i = 0; i < n / 8; i++) {
            if (data[2*i] != key) continue;
            uint32_t value = data[2*i+1];
            if (sum > UINT64_MAX - value) { fclose(fp); return 5; }
            sum += value;
        }
    }
    int read_error = ferror(fp);
    if (fclose(fp) || read_error) return 6;
    printf("%llu\n", (unsigned long long)sum);
    return 0;
}
